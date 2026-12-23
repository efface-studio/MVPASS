"""Operator and device tests use synthetic packages and isolated tenants."""

import os
import plistlib
from dataclasses import replace
from urllib.parse import urlsplit
from uuid import UUID

import pytest

from facepass import ota
from facepass.db import bind
from facepass.security import epoch
from tests.support import SYNC, Trial
from tests.test_install import configured, package
from tests.test_platform_console import staff

pytestmark = pytest.mark.skipif(not os.getenv("FP_CONTROL_URL"), reason="운영자 전용 DB 필요")
PATH = "/v1/platform/ota"
REPORT = dict(version=SYNC["app_version"], build=1, display=0, app=0)


def overview(t):
    result = t.http.get(PATH)
    assert result.status_code == 200
    return result.json()


def target(t, platform="android"):
    return dict(org=t.org, platform=platform)


def launch(t, headers, targets, **kwargs):
    data = {
        "revision": overview(t)["revision"],
        "title": "대기 화면 검증",
        "targets": targets,
        **kwargs,
    }
    result = t.http.post(PATH, json=data, headers=headers)
    assert result.status_code == 201, result.text[:250]
    return result.json()["revision"]


def test_sync_omits_ota_hints_until_display_is_acknowledged(trial):
    t = trial
    assert "ota_current" not in t.device.post("sync", SYNC)
    t.device.post("ota", REPORT)
    headers = staff(t)
    hint = {"display": 0, "build": 1}
    assert t.device.post("sync", SYNC)["ota_current"] == hint
    launch(t, headers, [target(t, "windows")], kind="display", display={"large": True})
    assert t.device.post("sync", SYNC)["ota_current"] == hint
    rev = launch(t, headers, [target(t)], kind="display", display={"language": "en"})
    assert "ota_current" not in t.device.post("sync", SYNC)
    t.device.post("ota", REPORT)
    assert "ota_current" not in t.device.post("sync", SYNC)
    t.device.post("ota", {**REPORT, "display": rev})
    assert t.device.post("sync", SYNC)["ota_current"] == {**hint, "display": rev}
    assert "ota_current" not in t.device.post("sync", {**SYNC, "app_version": "0.6.1"})


def test_idle_receipts_expire_and_do_not_hide_pending_updates(trial):
    t = trial
    t.device.post("sync", SYNC)
    t.device.post("ota", REPORT)
    with t.http.app.state.pool.connection() as db:
        bind(db, UUID(t.org), UUID(t.site))
        db.execute(
            "UPDATE kiosk_receipts SET last_seen=now()-interval '6 minutes' WHERE device_id=%s",
            (t.device.id,),
        )
    assert "ota_current" not in t.device.post("sync", SYNC)
    t.device.post("ota", REPORT)
    assert "ota_current" in t.device.post("sync", SYNC)
    with t.http.app.state.pool.connection() as db:
        bind(db, UUID(t.org), UUID(t.site))
        db.execute(
            "UPDATE kiosk_receipts SET status='installing' WHERE device_id=%s", (t.device.id,)
        )
    assert "ota_current" not in t.device.post("sync", SYNC)


def test_display_requires_operator_scope_and_current_revision(trial):
    t = trial
    t.device.post("sync", SYNC)
    assert t.http.get(PATH).status_code == 401
    headers = staff(t)
    index = overview(t)
    org = next(o for o in index["organizations"] if o["id"] == t.org)
    assert org["devices"][0]["id"] == t.device.id and org["devices"][0]["reported"] is None
    body = dict(
        title="크게 보기",
        kind="display",
        revision=index["revision"],
        targets=[target(t)],
        display=dict(
            ko="{기관명}에서\n즐거운 하루 보내세요", large=True, language="ja", background="light"
        ),
    )
    assert t.http.post(PATH, json=body).status_code == 403
    for bad in (
        {"display": {"en": "no tenant"}},
        {"display": {"ko": "{기관명}<script>"}},
        {"display": {"url": "https://example.org"}},
        {"targets": [target(t), target(t)]},
        {"targets": []},
        {"kind": "app"},
        {"display": {"large": 1}},
    ):
        assert t.http.post(PATH, json={**body, **bad}, headers=headers).status_code == 422
    first = t.http.post(PATH, json=body, headers=headers)
    assert first.status_code == 201
    revision = first.json()["revision"]
    assert t.http.post(PATH, json=body, headers=headers).status_code == 409
    result = t.device.post("ota", REPORT)
    assert result["action"] == "ota" and result["app"] is None and result["platform"] == "android"
    assert result["display"] == {
        "revision": revision,
        "en": "",
        "ja": "",
        "zh": "",
        **body["display"],
    }
    confirmed = t.device.post("ota", {**REPORT, "display": revision})
    assert confirmed["display"] is None
    index = overview(t)
    device = next(o for o in index["organizations"] if o["id"] == t.org)["devices"][0]
    assert device["display_revision"] == revision and device["build"] == 1
    t.device.post("ota", {**REPORT, "version": "bad"}, 409)
    t.device.post("ota", {**REPORT, "status": "success"}, 422)
    t.device.post("ota", {**REPORT, "build": 0}, 422)


def test_same_batch_three_platforms_and_tenant_boundaries(trial):
    t = trial
    ios, _ = t.pair(t.site, "ipados", "attendance")
    windows, _ = t.pair(t.site, "windows", "attendance")
    headers = staff(t)
    other = Trial(t.http, t.cfg, t.authority)
    targets = [target(t, k) for k in ["ios", "android", "windows"]]
    rev = launch(t, headers, targets, kind="display", display={"language": "en"})
    for d in [ios, t.device, windows, other.device]:
        d.post("sync", SYNC)
        out = d.post("ota", REPORT)
        if d is other.device:
            assert out["display"] is None
        else:
            assert out["display"]["revision"] == rev and out["display"]["language"] == "en"
    current = launch(t, headers, [target(t)], kind="display", display={})
    assert t.device.post("ota", REPORT)["display"]["language"] == "ko"
    stop = t.http.post(f"{PATH}/{current}/stop", json={"revision": current}, headers=headers)
    assert stop.status_code == 200
    assert t.device.post("ota", REPORT)["display"] is None
    assert ios.post("ota", REPORT)["display"]["revision"] == rev
    t.login()
    t.admin("POST", f"/devices/{t.device.id}/command", {"command": "block"})
    t.device.post("ota", REPORT, 403)


def test_signed_install_is_reviewed_temporary_and_revocable(trial, monkeypatch):
    t = configured(trial)
    t.device.post("sync", SYNC)
    headers = staff(t)
    org = next(o for o in overview(t)["organizations"] if o["id"] == t.org)
    one = {**target(t), "digest": org["packages"]["android"]["sha256"]}
    invalid = {
        "revision": overview(t)["revision"],
        "title": "invalid",
        "kind": "app",
        "targets": [one, {**target(t, "windows"), "digest": "1" * 64}],
    }
    assert t.http.post(PATH, json=invalid, headers=headers).status_code == 409
    assert t.device.post("ota", REPORT)["app"] is None
    assert t.device.post("sync", SYNC)["ota_current"] == {"build": 1, "display": 0}
    rev = launch(t, headers, [one], kind="app")
    assert "ota_current" not in t.device.post("sync", SYNC)
    item = t.device.post("ota", REPORT)["app"]
    assert "ota_current" not in t.device.post("sync", SYNC)
    url = item["url"]
    assert item["revision"] == rev and item["sha256"] == one["digest"]
    assert t.http.head(url).status_code == 200
    assert t.http.get(url, headers={"range": "bytes=0-4"}).content == b"synth"
    assert t.http.get(url, headers={"range": "bytes=0-1,2-4"}).status_code == 416
    assert t.http.get(url + "a").status_code == 404
    assert t.http.get(url.replace("MVPASS.apk", "manifest.plist")).status_code == 404
    assert t.http.get(url).content == b"synthetic installation fixture"
    with monkeypatch.context() as patch:
        patch.setattr(ota, "epoch", lambda: item["until"])
        assert t.http.get(url).status_code == 404
    assert t.device.post("ota", {**REPORT, "build": 4})["app"] is None
    t.device.post("sync", {**SYNC, "app_version": "0.3.0"})
    assert t.device.post("ota", {**REPORT, "build": 3, "version": "0.3.0"})["app"] is None
    device = next(o for o in overview(t)["organizations"] if o["id"] == t.org)["devices"][0]
    assert device["status"] == "installed"
    assert t.device.post("sync", {**SYNC, "app_version": "0.3.0"})["ota_current"]["build"] == 3
    assert (
        t.http.post(f"{PATH}/{rev}/stop", headers=headers, json={"revision": rev}).status_code
        == 200
    )
    assert t.http.get(url).status_code == 404
    rev = launch(t, headers, [one], kind="app")
    t.device.post("sync", SYNC)
    fresh = t.device.post("ota", REPORT)["app"]["url"]
    assert fresh != url and t.http.get(url).status_code == 404
    package(t.cfg, content=b"replacement")
    assert t.http.get(fresh).status_code == 404


def test_apple_manifest_separate_grant_and_correct_host(trial):
    t = configured(trial)
    package(t.cfg, "ios", org=t.org, until=epoch() + 800)
    ios, _ = t.pair(t.site, "ios", "attendance")
    ios.post("sync", SYNC)
    headers = staff(t)
    org = next(o for o in overview(t)["organizations"] if o["id"] == t.org)
    digest = org["packages"]["ios"]["sha256"]
    launch(t, headers, [{**target(t, "ios"), "digest": digest}], kind="app")
    t.cfg = replace(t.cfg, tenant_domain="mvpass.kr")
    t.http.app.state.settings = t.cfg
    item = ios.post("ota", REPORT)["app"]
    link = item["url"]
    assert urlsplit(link).hostname == t.slug + ".mvpass.kr"
    assert t.http.get(link.replace(t.slug, "other")).status_code == 404
    manifest = t.http.get(link)
    assert manifest.status_code == 200
    contents = plistlib.loads(manifest.content)["items"][0]
    assert contents["metadata"]["bundle-version"] == "3"
    ipa = contents["assets"][0]["url"]
    assert t.http.get(ipa).status_code == 200
    assert t.http.get(link.replace("manifest.plist", "MVPASS.ipa")).status_code == 404
