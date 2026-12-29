"""Check separate authorization, audit, retention and the actual spreadsheet cells."""

import secrets
from uuid import UUID, uuid4

from facepass.db import bind
from facepass.manage import create_admin
from tests.support import ADMIN
from tests.test_applications import apply, portal, resource
from tests.test_room_party import confirm, reservation, room_config
from tests.test_sheets import opened
from tests.test_web_members import Browser


def test_roster_sheet_is_separate_and_scoped(trial):
    t = trial
    key = portal(t)
    ref = resource(t)
    room_config(t, ref, {"mode": "mixed"})
    member = Browser(t).active()
    auth = confirm(member, ref)
    guest = {"role": "leader", "name": "=1+1", "phone": "01000006789"}
    created = apply(t, "submit", reservation(t, key, ref, auth, guest), 201)
    one = apply(t, "submit", reservation(t, key, ref, hour=12), 201)
    base = ADMIN + f"/applications/{t.site}/"
    url = base + created["id"] + "/companions.xlsx"
    labels, count = opened(t.http.get(url))
    assert count == 2
    assert {
        "대관 장소",
        "확인 방법",
        "회원 확인",
        "간편 입력",
        "인솔자",
        guest["name"],
        guest["phone"],
    }.issubset(set(labels))
    assert auth["code"] not in str(labels) and member.auth["login"] not in str(labels)
    assert "excel.room_companions" in t.http.get(ADMIN + "/audit").text
    main, _ = opened(t.http.get(ADMIN + "/applications?kind=room&excel=true"))
    assert guest["phone"] not in str(main) and guest["name"] not in str(main)
    assert t.http.get(base + one["id"] + "/companions.xlsx").status_code == 404
    assert t.http.get(url.replace(t.site, str(uuid4()))).status_code == 404
    pw = secrets.token_urlsafe(27)
    create_admin(t.slug, "readonly", pw, "auditor", UUID(t.site))
    t.login("readonly", pw)
    assert t.http.get(url).status_code == 403
    t.login()
    with t.http.app.state.pool.connection() as db:
        bind(db, UUID(t.org), UUID(t.site))
        db.execute("UPDATE applications SET contact_box=NULL WHERE id=%s", (created["id"],))
    assert t.http.get(url).status_code == 404
