import pytest
from fastapi.testclient import TestClient

from facepass.main import create_app
from facepass.manage import migrate
from tests.support import ORIGIN, Trial, settings


@pytest.fixture
def trial(tmp_path):
    cfg, key = settings(tmp_path)
    migrate()
    with TestClient(create_app(cfg), base_url=ORIGIN) as client:
        yield Trial(client, cfg, key)
