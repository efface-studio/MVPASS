"""No real faces, identifiers or launch credentials are required."""

import os
import secrets
from uuid import uuid4

import psycopg
import pytest

from facepass import face_trial
from facepass.security import epoch
from tests.support import SYNC
from tests.test_visits import make_service, mint
from tests.test_web_members import Browser

BUILD = "0.5.3"


def enable(t, d, lifetime=86400):
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        return str(
            db.execute(
                """INSERT INTO fp.ios_face_trials(org_id,site_id,device_id,key_hash,version,starts,expires)
            SELECT org_id,%s,device_id,sha256(public_key),%s,%s,%s FROM fp.device_credentials
            WHERE org_id=%s AND device_id=%s RETURNING id""",
                (t.site, BUILD, epoch() - 60, epoch() + lifetime, t.org, d.id),
            ).fetchone()[0]
        )


def credentials(t, web, trial_id):
    d = t.device
    key = d.post("operator", {"key": mint(t)})["grant"]
    member = d.post("member-login", {**web.auth, "intent": "trial-face"})
    assert member["action"] == "verified"
    return dict(trial=trial_id, grant=key, member=member["grant"])


def approval(t, web, trial_id):
    return {
        **credentials(t, web, trial_id),
        "ref": str(uuid4()),
        "version": 1,
        "personal": True,
        "biometric": True,
    }


def test_only_provisioned_phone_with_exact_key_and_version_can_report(trial):
    t = make_service(trial)
    d = t.device
    body = {**SYNC, "app_version": BUILD}
    assert d.post("sync", body)["services"]["face_status"] == "model"
    d.post("trial-gallery", {"trial": str(uuid4()), "refs": []}, 403)
    trial_id = enable(t, d)
    assert "face_trial" not in d.post("sync", SYNC)["services"]
    state = d.post("sync", body)
    assert state["action"] == "pending" and "lease_until" not in state
    assert state["services"]["face_status"] == "trial" and not state["services"]["face"]
    assert state["services"]["face_trial"]["id"] == trial_id
    waiting = d.post("sync", {**body, "health": "standby"})
    assert waiting["services"]["face_trial"]["id"] == trial_id
    assert waiting["action"] == "pending" and "lease_until" not in waiting
    assert t.admin("GET", "/dashboard")["errors"] == 0
    wrong = {"trial": str(uuid4()), "refs": []}
    d.post("trial-gallery", wrong, 403)
    assert d.post("trial-gallery", {"trial": trial_id, "refs": []})["tickets"] == {}
    for platform in ["ios", "ipados", "android", "windows"]:
        other, _ = t.pair(t.site, platform, "attendance")
        if platform != "ios":
            enable(t, other)
        assert "face_trial" not in other.post("sync", body)["services"]
        other.post("trial-gallery", {"trial": trial_id, "refs": []}, 403)
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute(
            "UPDATE fp.ios_face_trials SET key_hash=%s WHERE id=%s",
            (secrets.token_bytes(32), trial_id),
        )
    assert d.post("sync", body)["services"]["face_status"] == "model"
    d.post("trial-gallery", {"trial": trial_id, "refs": []}, 403)


@pytest.mark.parametrize("renew_operator", [False, True])
def test_retry_rechecks_gallery_without_repeating_member_login(trial, renew_operator):
    t = make_service(trial)
    web = Browser(t).active()
    d = t.device
    pilot = enable(t, d)
    d.post("sync", {**SYNC, "app_version": BUILD})
    key = mint(t)
    operator = d.post("operator", {"key": key})
    member = d.post("member-login", {**web.auth, "intent": "trial-face"})
    assert member["action"] == "verified"
    assert epoch() < operator["expires_at"] < member["expires_at"]

    # A failed capture never submits face data. Each restart refreshes eligibility.
    for _ in range(3):
        roster = d.post("trial-gallery", {"trial": pilot, "refs": []})
        assert roster["action"] == "eligible" and roster["tickets"] == {}
    assert t.admin("GET", "/visits")["total"] == 0

    data = {
        "trial": pilot,
        "grant": operator["grant"],
        "member": member["grant"],
        "ref": str(uuid4()),
        "version": 1,
        "personal": True,
        "biometric": True,
    }
    if renew_operator:
        renewed = d.post("operator", {"key": key})
        d.post("trial-enroll", data, 403)
        data["grant"] = renewed["grant"]
    assert d.post("trial-enroll", data)["action"] == "registered"
    d.post("trial-enroll", data, 403)


def test_enrollment_consent_member_grant_attendance_withdrawal(trial, monkeypatch):
    t = make_service(trial)
    web = Browser(t).active()
    d = t.device
    pilot = enable(t, d)
    d.post("sync", {**SYNC, "app_version": BUILD})
    consent = approval(t, web, pilot)
    ref = consent["ref"]
    for change in [
        {"personal": False},
        {"biometric": False},
        {"member": secrets.token_hex(32)},
        {"grant": secrets.token_urlsafe(32)},
    ]:
        d.post("trial-enroll", {**consent, **change}, 403)
    d.post("trial-enroll", {**consent, "image": "unsupported"}, 422)
    d.post("trial-enroll", {**consent, "biometric": 1}, 422)
    assert d.post("trial-enroll", consent)["action"] == "registered"
    d.post("trial-enroll", consent, 403)
    assert d.post("trial-enroll", approval(t, web, pilot))["action"] == "exists"
    assert t.admin("GET", "/visits")["total"] == 0
    refs = {"trial": pilot, "refs": [ref, str(uuid4())]}
    response = d.post("trial-gallery", refs)
    assert list(response["tickets"]) == [ref] and "name" not in response
    match = dict(trial=pilot, ref=ref, checked=response["checked"], ticket=response["tickets"][ref])
    d.post("trial-attend", {**match, "ref": str(uuid4())}, 403)
    with monkeypatch.context() as m:
        m.setattr(face_trial, "epoch", lambda: response["checked"] + 46)
        d.post("trial-attend", match, 403)
    assert d.post("trial-attend", match)["action"] == "attended"
    assert d.post("trial-attend", match)["action"] == "already_attended"
    visits = t.admin("GET", "/visits")
    assert visits["total"] == 1 and visits["items"][0]["method"] == "local_face"
    assert d.post("trial-withdraw", credentials(t, web, pilot))["ref"] == ref
    assert not d.post("trial-gallery", refs)["tickets"]
    assert d.post("trial-attend", match)["action"] == "disabled"


def test_consent_grants_separate_and_tenant_restricted(trial):
    t = make_service(trial)
    web = Browser(t).active()
    d = t.device
    pilot = enable(t, d)
    d.post("sync", {**SYNC, "app_version": BUILD})
    t.admin("PUT", "/portals/" + t.site + "/kiosk", {"enabled": True})
    data = approval(t, web, pilot)
    d.post("apply", {"kind": "room", "grant": data["member"]}, 403)
    ordinary = d.post("member-login", {**web.auth, "intent": "service"})
    d.post("trial-enroll", {**data, "member": ordinary["grant"]}, 403)
    with psycopg.connect(os.environ["FP_DATABASE_URL"]) as db:
        assert (
            db.execute("SELECT count(*) FROM fp.ios_face_trials WHERE id=%s", (pilot,)).fetchone()[
                0
            ]
            == 0
        )
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            db.execute("DELETE FROM fp.ios_face_trials WHERE id=%s", (pilot,))


def test_disabled_membership_and_permission_rechecked_after_camera(trial):
    t = make_service(trial)
    web = Browser(t).active()
    d = t.device
    pilot = enable(t, d)
    d.post("sync", {**SYNC, "app_version": BUILD})
    consent = approval(t, web, pilot)
    assert d.post("trial-enroll", consent)["action"] == "registered"
    refs = {"trial": pilot, "refs": [consent["ref"]]}
    gallery = d.post("trial-gallery", refs)
    match = dict(
        trial=pilot,
        ref=consent["ref"],
        checked=gallery["checked"],
        ticket=gallery["tickets"][consent["ref"]],
    )
    t.admin("PUT", f"/people/{web.person}/sites/{t.site}", {**t.permission, "enabled": False}, 204)
    assert d.post("trial-attend", match)["action"] == "disabled"
    assert not d.post("trial-gallery", refs)["tickets"]
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        db.execute("DELETE FROM fp.ios_face_trials WHERE id=%s", (pilot,))
        assert not db.execute(
            "SELECT 1 FROM fp.ios_face_links WHERE trial_id=%s", (pilot,)
        ).fetchone()
    d.post("trial-attend", match, 403)
    d.post("trial-gallery", refs, 403)
    assert t.admin("GET", "/visits")["total"] == 0


def test_expired_and_wrong_purpose_have_no_biometric_or_access_privileges(trial):
    t = make_service(trial)
    web = Browser(t).active()
    d = t.device
    pilot = enable(t, d, lifetime=-1)
    body = {**SYNC, "app_version": BUILD}
    assert "face_trial" not in d.post("sync", body)["services"]
    d.post("member-login", {**web.auth, "intent": "trial-face"}, 403)
    d.post("trial-gallery", {"trial": pilot, "refs": []}, 403)
    for purpose in ("reservation", "access"):
        other, _ = t.pair(t.site, "ios", purpose)
        ref = enable(t, other)
        assert "face_trial" not in other.post("sync", body)["services"]
        other.post("trial-gallery", {"trial": ref, "refs": []}, 403)
