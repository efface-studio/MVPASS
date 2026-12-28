"""Use the credential sets mounted by ops/mvpass/compose.yaml."""

import os
import secrets
import sys

import pytest
import uvicorn

import container
from facepass import manage


@pytest.fixture
def mounted(monkeypatch):
    requested = []
    # Keep the application's real connection settings out of this CLI test.
    monkeypatch.setattr(os, "environ", {})

    def secret(name):
        requested.append(name)
        return secrets.token_urlsafe(24)

    monkeypatch.setattr(container, "secret", secret)
    return requested


def test_operator_recovery_uses_only_management_secrets(mounted, monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["container.py", "operator-recovery", "operator-test"])
    monkeypatch.setattr(sys.stdin, "isatty", lambda: True)
    monkeypatch.setattr(sys.stdout, "isatty", lambda: True)
    monkeypatch.setattr("builtins.input", lambda _: "operator-test")
    issued = []
    monkeypatch.setattr(
        manage, "operator_recovery", lambda login: issued.append(login) or secrets.token_urlsafe(24)
    )
    container.main()
    capsys.readouterr()
    assert issued == ["operator-test"]
    assert set(mounted) == {"db_app", "db_control", "db_owner"}
    assert "FP_ADMIN_URL" in os.environ


@pytest.mark.parametrize("interactive", [True, False])
def test_recovery_requires_terminal_and_matching_login(mounted, monkeypatch, interactive):
    monkeypatch.setattr(sys, "argv", ["container.py", "operator-recovery", "operator-test"])
    monkeypatch.setattr(sys.stdin, "isatty", lambda: interactive)
    monkeypatch.setattr(sys.stdout, "isatty", lambda: interactive)
    monkeypatch.setattr("builtins.input", lambda _: "other" if interactive else "operator-test")
    monkeypatch.setattr(manage, "operator_recovery", lambda _: pytest.fail("unexpected issue"))
    with pytest.raises(SystemExit) as error:
        container.main()
    assert error.value.code == 2


@pytest.mark.parametrize("service", ["serve", "devices"])
def test_runtime_does_not_request_owner(mounted, monkeypatch, service):
    monkeypatch.setattr(sys, "argv", ["container.py", service])
    monkeypatch.setattr(uvicorn, "run", lambda *args, **kw: None)
    container.main()
    assert "db_owner" not in mounted and "FP_ADMIN_URL" not in os.environ
    assert ("db_control" in mounted) == (service == "serve")
