"""Signed test-only byte strings. No package, production account or real device is used."""

import hashlib
import json
import plistlib
import secrets
import shutil
from dataclasses import replace
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec

from facepass import install, releases
from facepass.manage import create_admin
from facepass.security import b64, canonical, epoch
from tests.support import Trial


def package(
    cfg, platform="android", content=b"synthetic installation fixture", org=None, until=None
):
    folder = cfg.releases / UUID(org).hex if org else cfg.releases
    folder.mkdir(exist_ok=True)
    meta = {
        "platform": platform,
        "version": "0.3.0",
        "build": 3,
        "size": len(content),
        "sha256": hashlib.sha256(content).hexdigest(),
        "certificate": None if platform == "windows" else hashlib.sha256(b"test").hexdigest(),
        "org_id": org,
        "valid_until": until,
    }
    blob = canonical(meta)
    signature = cfg.signer.sign(releases.DOMAIN + blob, ec.ECDSA(hashes.SHA256()))
    file = folder / (meta["sha256"] + Path(releases.FILES[platform][0]).suffix)
    file.write_bytes(content)
    (folder / f"{platform}.json").write_text(
        json.dumps({"payload": b64(blob), "signature": b64(signature)})
    )
    return file


def configured(t):
    t.cfg = replace(t.cfg, releases=t.cfg.models / "installers")
    t.http.app.state.settings = t.cfg
    package(t.cfg)
    return t


def issue(t, platform="android"):
    link = t.admin("POST", "/install", {"platform": platform, "minutes": 15}, 201)
    assert set(link["matrix"][0]) <= {"0", "1"}
    return link


def open_link(t, link, status=200, **kwargs):
    code = urlsplit(link["url"]).fragment
    result = t.http.post("/v1/install/open", json={"code": code}, **kwargs)
    assert result.status_code == status
    if status == 200:
        assert (
            "HttpOnly" in result.headers["set-cookie"] and "Secure" in result.headers["set-cookie"]
        )
        return result.json()


def test_invite_scope_range_and_revocation(trial):
    t = configured(trial)
    state = t.admin("GET", "/install")
    assert not state["links"] and state["packages"]["windows"] is None
    assert state["packages"]["android"]["name"] == "MVPASS.apk"
    t.admin("POST", "/install", {"platform": "ios"}, 409)
    t.admin("POST", "/install", {"platform": "android", "minutes": 3000}, 422)
    invite = issue(t)
    ref = urlsplit(invite["url"]).fragment.split(".")[0]
    path = f"/v1/install/{ref}"
    assert t.http.get(path + "/MVPASS.apk").status_code == 404
    assert t.http.get(path + "/info").status_code == 404
    assert "/install#" in invite["url"]
    open_link(t, invite, 403, headers={"origin": "https://elsewhere.invalid"})
    wrong = {
        **invite,
        "url": invite["url"][:-2] + "Q" + ("Q" if not invite["url"].endswith("Q") else "A"),
    }
    open_link(t, wrong, 404)
    details = open_link(t, invite)
    endpoint = details["download"]
    assert (
        details["manifest"] is None
        and details["organization"] == t.admin("GET", "/me")["organization"]
    )
    assert t.http.get(path + "/info").json()["package"] == details["package"]
    assert t.http.get(path + "/MVPASS.ipa").status_code == 404
    assert t.http.head(endpoint).status_code == 200
    assert not t.http.head(endpoint).content
    assert t.admin("GET", "/install")["links"][0]["downloads"] == 0
    result = t.http.get(endpoint)
    assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
    assert hashlib.sha256(result.content).hexdigest() == details["package"]["sha256"]
    segment = t.http.get(endpoint, headers={"range": "bytes=3-6"})
    assert segment.status_code == 206 and segment.content == result.content[3:7]
    for bad in ["bytes=0-1,4-6", "bytes=9999999-", "bytes=1-0", "bytes=--"]:
        assert t.http.get(endpoint, headers={"range": bad}).status_code == 416
    row = t.admin("GET", "/install")["links"][0]
    assert row["downloads"] == 1 and "url" not in row and "code" not in row
    route = "/install/" + row["id"]
    assert t.admin("POST", route + "/share")["url"] == invite["url"]
    t.admin("DELETE", route, status=204)
    assert t.http.get(endpoint).status_code == 404
    assert not t.admin("GET", "/install")["links"]
    open_link(t, invite, 404)


def test_expiry_and_replaced_manifest(trial, monkeypatch):
    t = configured(trial)
    invite = issue(t)
    link = open_link(t, invite)
    file = package(t.cfg)
    raw = file.read_bytes()
    file.write_bytes(bytes(len(raw)))
    assert t.http.get(link["download"]).status_code == 404
    assert not t.admin("GET", "/install")["packages"]["android"]
    file.write_bytes(raw)
    assert t.http.get(link["download"]).status_code == 200
    file.unlink()
    target = file.parent / "moved"
    target.write_bytes(raw)
    file.symlink_to(target)
    assert t.http.get(link["download"]).status_code == 404
    file.unlink()
    package(t.cfg, content=b"next release")
    open_link(t, invite, 404)
    new = issue(t)
    new_link = open_link(t, new)
    manifest = t.cfg.releases / "android.json"
    metadata = json.loads(manifest.read_text())
    metadata["signature"] = b64(b"untrusted")
    manifest.write_text(json.dumps(metadata))
    assert t.http.get(new_link["download"]).status_code == 404
    package(t.cfg, content=b"next release")
    monkeypatch.setattr(install, "epoch", lambda: new["expires"])
    open_link(t, new, 404)
    assert t.http.get(new_link["download"]).status_code == 404


def test_installer_issuer_tenant_role_and_site(trial):
    t = configured(trial)
    password = secrets.token_urlsafe(20)
    second = t.admin("POST", "/sites", {"name": "분관"}, 201)["id"]
    invite = issue(t)
    for user, role, site in (
        ("staff1", "manager", t.site),
        ("staff2", "manager", second),
        ("reader", "auditor", t.site),
    ):
        create_admin(t.slug, user, password, role, UUID(site))
    t.login("reader", password)
    t.admin("GET", "/install", status=403)
    t.admin("POST", "/install", {"platform": "android"}, 403)
    t.login("staff1", password)
    assert not t.admin("GET", "/install")["links"]
    t.admin("DELETE", "/install/" + invite["id"], status=404)
    scoped = issue(t)
    t.login("staff2", password)
    assert not t.admin("GET", "/install")["links"]
    t.admin("POST", "/install/" + scoped["id"] + "/share", status=404)
    other = Trial(t.http, t.cfg, t.authority)
    assert not other.admin("GET", "/install")["links"]
    other.admin("DELETE", "/install/" + scoped["id"], status=404)
    t.http.app.state.settings = replace(t.cfg, tenant_domain="mvpass.test")
    for prefix, expected in [(other.slug, 404), ("admin", 404), (t.slug, 200)]:
        host = prefix + ".mvpass.test"
        open_link(t, scoped, expected, headers={"host": host, "origin": "https://" + host})
    t.http.app.state.settings = t.cfg
    t.login()
    assert len(t.admin("GET", "/install")["links"]) == 2
    t.admin("DELETE", "/install/" + scoped["id"], status=204)
    open_link(t, scoped, 404)


def test_ios_ipa_scoped_to_registered_org_only(trial):
    t = configured(trial)
    package(t.cfg, "ios", b"synthetic ios", t.org, epoch() + 7200)
    invite = issue(t, "ios")
    details = open_link(t, invite)
    manifest = details["manifest"]
    assert manifest and manifest.startswith("https://")
    t.http.cookies.clear()
    assert t.http.get(details["download"]).status_code == 404
    plist = t.http.get(manifest)
    assert plist.status_code == 200 and plist.headers["content-type"].startswith("text/xml")
    record = plistlib.loads(plist.content)["items"][0]
    assert record["metadata"]["bundle-identifier"] == "studio.efface.facepass"
    ipa = record["assets"][0]["url"]
    assert t.http.get(ipa).content == b"synthetic ios"
    assert t.http.get(manifest.replace("manifest.plist", "MVPASS.ipa")).status_code == 404
    other = Trial(t.http, t.cfg, t.authority)
    shutil.copytree(t.cfg.releases / UUID(t.org).hex, t.cfg.releases / UUID(other.org).hex)
    other.admin("POST", "/install", {"platform": "ios"}, 409)
    t.login()
    t.admin("DELETE", "/install/" + invite["id"], status=204)
    assert t.http.get(manifest).status_code == 404 and t.http.get(ipa).status_code == 404


def test_unsigned_windows_notice_and_missing_catalog(trial):
    trial.admin("POST", "/install", {"platform": "windows"}, 409)
    t = configured(trial)
    package(t.cfg, "windows", b"synthetic zip")
    data = open_link(t, issue(t, "windows"))
    assert data["package"]["certificate"] is None
    response = t.http.get(data["download"])
    assert (
        response.content == b"synthetic zip"
        and response.headers["content-type"] == "application/zip"
    )
