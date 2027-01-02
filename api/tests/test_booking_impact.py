"""Review calendar edits without leaking contacts or silently canceling commitments."""

from random import Random

from facepass.booking_impact import lost_spans
from facepass.booking_rules import Rules
from tests.test_applications import action, apply, portal, public_form, resource
from tests.test_booking_rules import BASE, DAY, HOUR, clock, configure, rules

FIRST = BASE + 9 * HOUR


def calendar(start=540, end=675, **change):
    return rules(blocks=[{"day": DAY.isoformat(), "start": start, "end": end}], **change)


def preview(t, proposal, revision=1, room="", status=200, offset=0):
    return t.admin(
        "POST",
        f"/booking-rules/{t.site}/conflicts?offset={offset}"
        + ("&resource_id=" + room if room else ""),
        {"revision": revision, "settings": proposal},
        status,
    )


def confirm(t, settings, token, revision=1, room="", status=200):
    return t.admin(
        "PUT",
        f"/booking-rules/{t.site}" + ("?resource_id=" + room if room else ""),
        {"revision": revision, "settings": settings, "keep_existing": token},
        status,
    )


def book(t, key, room, when=FIRST, code=201):
    data = {**public_form(t, key, "room", room), "starts": when, "ends": when + HOUR}
    return apply(t, "submit", data, code)


def test_review_invalidated_by_new_booking_and_actor_action(trial, monkeypatch):
    t = trial
    clock(monkeypatch)
    room, key = resource(t), portal(t)
    configure(t, rules())
    proposal = calendar()
    assert preview(t, proposal)["total"] == 0
    first = book(t, key, room)
    configure(t, proposal, revision=1, code=409)
    old = preview(t, proposal)
    assert old["rows"] == [
        {"name": "연습실", "starts": FIRST, "ends": FIRST + HOUR, "state": "approved"}
    ]
    assert old["total"] == 1 and len(old["token"]) == 64
    assert first["id"] not in str(old) and "가상 신청자" not in str(old)
    confirm(t, calendar(555), old["token"], status=409)
    later = book(t, key, room, FIRST + HOUR)
    confirm(t, proposal, old["token"], status=409)
    both = preview(t, proposal)
    assert both["total"] == 2 and both["token"] != old["token"]
    action(t, first["id"], "cancel")
    confirm(t, proposal, both["token"], status=409)
    only = preview(t, proposal)
    assert only["total"] == 1 and only["token"] != old["token"]
    assert confirm(t, proposal, only["token"])["revision"] == 2
    preview(t, proposal, status=409)
    # Previous conflicts do not reappear for unrelated policy changes.
    assert preview(t, calendar(automatic=False), 2)["total"] == 0
    configure(t, calendar(automatic=False), revision=2)
    book(t, key, room, code=409)
    action(t, later["id"], "cancel")


def test_overrides_and_reverting_to_inherited_policy(trial, monkeypatch):
    t = trial
    clock(monkeypatch)
    primary, extra = resource(t), resource(t, name="체육관")
    key = portal(t)
    configure(t, rules())
    configure(t, rules(automatic=False), extra)
    book(t, key, primary)
    book(t, key, extra)
    proposal = calendar()
    info = preview(t, proposal)
    assert info["total"] == 1 and info["rows"][0]["name"] == "연습실"
    confirm(t, proposal, info["token"])
    revert = preview(t, None, room=extra)
    assert revert["total"] == 1 and revert["rows"][0]["state"] == "pending"
    assert revert["rows"][0]["name"] == "체육관"
    confirm(t, None, info["token"], room=extra, status=409)
    confirm(t, None, revert["token"], room=extra)
    assert preview(t, calendar(540, 600), 2)["total"] == 0
    assert preview(t, None, 2)["total"] == 0


def test_first_rule_contact_boundary_and_different_asset(trial, monkeypatch):
    t = trial
    clock(monkeypatch)
    ref, key = resource(t), portal(t)
    book(t, key, ref)
    assert preview(t, calendar(600, 800), revision=0)["total"] == 0
    assert preview(t, calendar(599, 800), revision=0)["total"] == 1
    preview(t, calendar(), 0, resource(t, kind="item"), 404)
    configure(t, calendar(600, 800), revision=0)
    assert preview(t, calendar(590, 720))["total"] == 1
    clock(monkeypatch, FIRST + HOUR)
    assert preview(t, calendar())["total"] == 0


def test_review_pages_bind_the_full_result_and_ignore_other_sites(trial, monkeypatch):
    t = trial
    clock(monkeypatch)
    key = portal(t)
    configure(t, rules())
    for i in range(21):
        book(t, key, resource(t, name=f"검증 공간 {i}"))
    second = t.admin("POST", "/sites", {"name": "별관"}, 201)["id"]
    other = resource(t, name="다른 사업장", site=second)
    preview(t, calendar(), 0, other, 404)
    proposal = calendar()
    page = preview(t, proposal)
    following = preview(t, proposal, offset=20)
    assert page["token"] == following["token"]
    assert page["total"] == 21 and len(page["rows"]) == page["page_size"] == 20
    assert following["offset"] == 20 and len(following["rows"]) == 1
    names = {row["name"] for row in page["rows"] + following["rows"]}
    assert names == {f"검증 공간 {i}" for i in range(21)}
    confirm(t, proposal, following["token"])


def test_overlapping_blocks_are_compared_by_available_segments():
    rnd = Random(717)

    def random_schedule():
        open_minutes = set(range(540, 1080))
        blocks = []
        for _ in range(10):
            start = rnd.randrange(1440)
            end = rnd.randrange(start + 1, min(1440, start + 200) + 1)
            blocks.append({"day": DAY, "start": start, "end": end})
            open_minutes.difference_update(range(start, end))
        return Rules.model_validate(rules(blocks=blocks)), open_minutes

    for _ in range(160):
        before, available = random_schedule()
        after, remaining = random_schedule()
        lost = set()
        for begin, end in lost_spans(before, after, DAY):
            assert begin < end
            lost.update(range((begin - BASE) // 60, (end - BASE) // 60))
        assert lost == available - remaining
