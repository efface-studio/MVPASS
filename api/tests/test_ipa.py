"""Isolated operator API and real hand-off, with a synthetic Ad Hoc signer."""

import base64
import hashlib
import os
import secrets
import stat
import zipfile
from dataclasses import replace
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from cryptography.hazmat.primitives import serialization

from facepass import ipa, releases
from facepass.security import b64, epoch
from tests.support import Trial
from tests.test_install import package
from tests.test_ota import overview
from tests.test_platform_console import staff

URL = "/v1/platform/ota/ios"
BODY = b"PK\x03\x04" + (b"sample" * 20000)


@pytest.fixture
def host(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "ops/mvpass"))
    import ipa_service

    return ipa_service


@pytest.fixture
def inbox(trial, host, tmp_path, monkeypatch):
    if not os.getenv("FP_CONTROL_URL"):
        pytest.skip("운영자 전용 DB 필요")
    vault = tmp_path / "vault"
    vault.mkdir(mode=0o700)
    trial.cfg = replace(trial.cfg, releases=vault / "apps")
    trial.http.app.state.settings = trial.cfg
    trial.cfg.releases.mkdir(mode=0o700)
    monkeypatch.setenv("MVPASS_SECRETS_DIR", str(vault))
    der = trial.cfg.signer.private_bytes(
        serialization.Encoding.DER, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    )
    (vault / "signer").write_text(b64(der))
    (vault / "ios-team").write_text("A" * 10)
    settings = host.setup(vault)
    root = vault / "ipa-inbox"
    (root / "worker").touch()
    device = secrets.token_hex(20)

    def inspect(artifact, temp, org, team):
        assert team == "A" * 10 and artifact.read_bytes() == BODY
        return dict(
            version="1.0.0", build=6, org_id=org, certificate="c" * 64, valid_until=epoch() + 600
        ), {device}

    monkeypatch.setattr(host, "inspect_ipa", inspect)

    def process(url):
        folder = root / UUID(url.split("/")[-1]).hex
        host.handle(vault, folder, *settings)
        assert device not in str(list((vault / "ios-registry").iterdir()))
        assert device not in (folder / "result.json").read_text()
        return folder

    return process


def begin(trial, headers, org=None):
    r = trial.http.post(
        URL + "/start", json={"org": org or trial.org, "size": len(BODY)}, headers=headers
    )
    assert r.status_code == 201, r.text
    assert r.json()["partSize"] == ipa.PART
    return URL + "/" + r.json()["id"]


def post(t, url, headers, data=None):
    return t.http.post(url, json=data, headers=headers)


def send(t, url, h, alter=False):
    pieces = [BODY[i : i + ipa.PART] for i in range(0, len(BODY), ipa.PART)]
    hashes = b"".join(hashlib.sha256(p).digest() for p in pieces)
    digest = {"digest": hashlib.sha256(hashes).hexdigest()}
    for i in reversed(range(len(pieces))):
        chunk = {"index": i, "body": base64.b64encode(pieces[i]).decode()}
        assert post(t, url + "/part", h, chunk).status_code == 200
        if i == 1:
            assert post(t, url + "/check", h, digest).status_code == 409
    if alter:
        digest = {"digest": "a" * 64}
    assert post(t, url + "/check", h, digest).status_code == 202
    assert post(t, url + "/part", h, chunk).status_code == 409


def test_ipa_permissions_limits_and_cancellation(trial, inbox):
    t = trial
    target = {"org": t.org, "size": len(BODY)}
    assert post(t, URL + "/start", {}, target).status_code == 401
    h = staff(t)
    assert post(t, URL + "/start", {}, target).status_code == 403
    for bad in [{"size": 0}, {"size": ipa.MAX_SIZE + 1}, {"path": "x"}]:
        assert post(t, URL + "/start", h, target | bad).status_code == 422
    assert post(t, URL + "/start", h, target | {"org": str(uuid4())}).status_code == 409
    url = begin(t, h)
    assert post(t, URL + "/start", h, target).status_code == 409
    for index, code in [(0, 422), (2, 409)]:
        assert post(t, url + "/part", h, {"index": index, "body": "WW55"}).status_code == code
    assert post(t, url + "/cancel", {}).status_code == 403
    assert post(t, url + "/cancel", h).status_code == 200
    assert t.http.get(url).status_code == 404
    other = begin(t, h)
    h2 = staff(t)
    assert t.http.get(other).status_code == 404
    assert post(t, other + "/cancel", h2).status_code == 404
    (t.cfg.releases.parent / "ipa-inbox" / "worker").unlink()
    assert post(t, URL + "/start", h2, target).status_code == 503


def test_ipa_can_only_commit_reviewed_org_and_does_not_publish(trial, inbox):
    t = trial
    h = staff(t)
    other = Trial(t.http, t.cfg, t.authority)
    before = overview(t)["revision"]
    url = begin(t, h)
    send(t, url, h)
    assert t.http.get(url).json() == {"status": "checking"}
    folder = inbox(url)
    state = t.http.get(url).json()
    assert state["status"] == "ready" and state["preview"]["devices"] == 1
    assert not (t.cfg.releases / UUID(t.org).hex).exists()
    assert post(t, url + "/commit", h, {"digest": "b" * 64}).status_code == 409
    digest = {"digest": state["preview"]["sha256"]}
    assert post(t, url + "/commit", h, digest).status_code == 202
    assert t.http.get(url).json() == {"status": "publishing"}
    assert post(t, url + "/cancel", h).status_code == 409
    inbox(url)
    assert not (folder / "payload.ipa").exists()
    assert t.http.get(url).json()["status"] == "registered"
    assert releases.release(t.cfg, "ios", UUID(t.org)).path.read_bytes() == BODY
    assert releases.release(t.cfg, "ios", UUID(other.org)) is None
    assert overview(t)["revision"] == before
    second = begin(t, h, other.org)
    send(t, second, h)
    inbox(second)
    assert t.http.get(second).json() == {"status": "failed", "error": "scope"}
    again = begin(t, h)
    send(t, again, h)
    inbox(again)
    assert t.http.get(again).json()["error"] == "version"


@pytest.mark.parametrize("kind", ["upload", "signature", "payload", "registration", "expired"])
def test_ipa_mismatch_keeps_existing_package(trial, inbox, kind):
    t = trial
    package(t.cfg, "ios", org=t.org, until=epoch() + 600)
    h = staff(t)
    url = begin(t, h)
    send(t, url, h, kind == "upload")
    path = inbox(url)
    if kind == "upload":
        assert t.http.get(url).json()["error"] == "transfer"
    else:
        digest = {"digest": t.http.get(url).json()["preview"]["sha256"]}
        job = path / "request.json"
        if kind == "signature":
            job.write_bytes(b"{}")
            assert post(t, url + "/commit", h, digest).status_code == 404
        elif kind == "payload":
            (path / "payload.ipa").write_bytes(BODY[::-1])
            assert post(t, url + "/commit", h, digest).status_code == 202
            inbox(url)
            assert t.http.get(url).json()["error"] == "transfer"
        elif kind == "registration":
            package(t.cfg, "ios", content=b"newer packages", org=t.org, until=epoch() + 600)
            assert post(t, url + "/commit", h, digest).status_code == 409
        else:
            ticket = ipa.read(job, ipa.Ticket, t.cfg.signer.public_key())
            ticket.expires = epoch() - 1
            ipa.write(job, ticket, t.cfg.signer)
            assert post(t, url + "/commit", h, digest).status_code == 410
    assert releases.release(t.cfg, "ios", UUID(t.org)).info.build == 3


@pytest.mark.parametrize(
    "entry", ["../m", "payload/../data", "/etc/name", "Payload/test\\x", "symlink", "case", "pilot"]
)
def test_ipa_rejects_unsafe_entries(host, tmp_path, entry):
    import release_apps

    path = tmp_path / "test.ipa"
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("Payload/FacePass.app/test", b"sample")
        if entry == "symlink":
            link = zipfile.ZipInfo("Payload/FacePass.app/link")
            link.external_attr = (stat.S_IFLNK | 0o777) << 16
            archive.writestr(link, "../file")
        else:
            name = {
                "case": "PAYLOAD/FacePass.app/TEST",
                "pilot": "Payload/FacePass.app/model.onnx",
            }.get(entry, entry)
            archive.writestr(name, b"sample")
    with pytest.raises(host.InvalidIPA):
        release_apps.extract_ipa(path, tmp_path / "extract")
    assert not (tmp_path / "m").exists()


def test_failed_publication_releases_only_new_reservations(trial, inbox, host, monkeypatch):
    t = trial
    h = staff(t)
    other = Trial(t.http, t.cfg, t.authority)
    package(t.cfg, "ios", org=t.org, until=epoch() + 600)
    previous = releases.release(t.cfg, "ios", UUID(t.org))
    url = begin(t, h)
    send(t, url, h)
    inbox(url)
    digest = {"digest": t.http.get(url).json()["preview"]["sha256"]}
    assert post(t, url + "/commit", h, digest).status_code == 202

    def interrupted(*args):
        raise OSError("insufficient disk space")

    monkeypatch.setattr(host, "publish", interrupted)
    inbox(url)
    assert t.http.get(url).json() == {"status": "failed", "error": "storage"}
    assert releases.release(t.cfg, "ios", UUID(t.org)).info == previous.info
    other_url = begin(t, h, other.org)
    send(t, other_url, h)
    inbox(other_url)
    assert t.http.get(other_url).json()["status"] == "ready"


def test_recover_after_release_replaced_before_acknowledgement(trial, inbox, host, monkeypatch):
    t = trial
    h = staff(t)
    url = begin(t, h)
    send(t, url, h)
    inbox(url)
    digest = {"digest": t.http.get(url).json()["preview"]["sha256"]}
    assert post(t, url + "/commit", h, digest).status_code == 202
    write = ipa.write

    def power_loss(path, message, key):
        if path.name == "result.json":
            raise OSError("interrupted")
        return write(path, message, key)

    with monkeypatch.context() as m:
        m.setattr(ipa, "write", power_loss)
        with pytest.raises(OSError):
            inbox(url)
    assert releases.release(t.cfg, "ios", UUID(t.org)).info.sha256 == digest["digest"]
    monkeypatch.setattr(host, "publish", lambda *_: pytest.fail("duplicate publication"))
    inbox(url)
    assert t.http.get(url).json()["status"] == "registered"


def test_uncommitted_ticket_cleanup_and_expiry(trial, inbox, host):
    t = trial
    h = staff(t)
    url = begin(t, h)
    send(t, url, h)
    folder = inbox(url)
    assert post(t, url + "/cancel", h).status_code == 200
    assert not folder.exists()
    url = begin(t, h)
    send(t, url, h)
    folder = inbox(url)
    job = folder / "request.json"
    ticket = ipa.read(job, ipa.Ticket, t.cfg.signer.public_key())
    ticket.expires = epoch() - 1
    ipa.write(job, ticket, t.cfg.signer)
    vault = t.cfg.releases.parent
    host.handle(vault, folder, *host.setup(vault))
    assert not folder.exists() and not (t.cfg.releases / UUID(t.org).hex).exists()
