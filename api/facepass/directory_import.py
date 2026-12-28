"""Two-step CSV import for new directory entries. No credentials or consent fields."""

import csv
import hmac
from collections import Counter
from io import StringIO
from unicodedata import normalize
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, ValidationError

from .auth import Admin, admin
from .forms import check_answers, site_form, store_signup
from .schema import Data, FormAnswers, Person, Stamp
from .security import canonical, epoch

router = APIRouter(prefix="/v1/admin", tags=["사용자 명단 등록"])
MAX_ROWS = 500
COLUMNS = ["사용자 번호", "이름", "소속"]


class Batch(Data):
    site_id: UUID
    starts: Stamp
    ends: Stamp
    revision: int = Field(ge=0, le=2147483647, strict=True)
    source: str = Field(min_length=1, max_length=65536, repr=False)
    approval: str | None = Field(default=None, pattern=r"^[0-9]{10}\.[a-f0-9]{64}$", repr=False)


def read_rows(source, fields):
    if "\0" in source or "\ufffd" in source or len(source.encode()) > 98304:
        raise HTTPException(422, "96KB 이내의 CSV UTF-8 파일로 저장해 주세요.")
    reader = csv.reader(StringIO(source.lstrip("\ufeff"), newline=""), strict=True)
    columns = COLUMNS + ["필수 · " + q["label"] for q in fields]
    try:
        if next(reader, None) != columns:
            raise HTTPException(
                422, "열 이름이나 순서가 다릅니다. 이 사업장의 최신 양식을 사용해 주세요."
            )
        result = []
        for cells in reader:
            if any(c.strip() for c in cells):
                if len(result) >= MAX_ROWS:
                    raise HTTPException(
                        422, "한 번에 500명까지 등록할 수 있습니다. 파일을 나눠 주세요."
                    )
                result.append((reader.line_num, [normalize("NFC", c.strip()) for c in cells]))
    except csv.Error as exc:
        raise HTTPException(
            422, f"{reader.line_num}행의 구분 기호와 따옴표를 확인해 주세요."
        ) from exc
    if not result:
        raise HTTPException(422, "파일에 등록할 명단이 없습니다.")
    return result


def preview(ctx: Admin, data: Batch, form: dict):
    fields = [f for f in form["fields"] if f["required"] and f["visible"]]
    if any(f["kind"] == "check" for f in fields):
        raise HTTPException(
            422, "필수 확인란이 있어 개별 등록이 필요합니다. 확인 응답은 명단에 포함할 수 없습니다."
        )
    rows = read_rows(data.source, fields)
    counts = Counter(cells[0] for _, cells in rows)
    existing = {
        r["employee_no"]
        for r in ctx.conn.execute(
            """SELECT employee_no FROM users WHERE org_id=%s AND employee_no=ANY(%s)""",
            (ctx.org, list(counts)),
        ).fetchall()
    }
    items = []
    ready = []
    for line, cells in rows:
        number, name, affiliation = (cells + ["", ""])[:3]
        item = {
            "line": line,
            "employee_no": number[:64],
            "name": name[:80],
            "affiliation": affiliation[:80],
            "error": "",
        }
        items.append(item)
        if len(cells) != len(COLUMNS) + len(fields):
            item["error"] = "열 개수 확인"
        elif not number or not name:
            item["error"] = "사용자 번호와 이름은 필수입니다."
        elif counts[number] > 1:
            item["error"] = "파일에 같은 번호가 있습니다."
        elif number in existing:
            item["error"] = "이미 등록된 사용자 번호입니다."
        else:
            try:
                person = Person(name=name, employee_no=number, affiliation=affiliation)
                submitted = FormAnswers(
                    revision=data.revision,
                    answers={f["key"]: value for f, value in zip(fields, cells[3:], strict=True)},
                )
                answers = check_answers(form, submitted)
            except ValidationError as exc:
                key = exc.errors(include_input=False)[0]["loc"][0]
                item["error"] = (
                    "번호는 영문·숫자와 . _ - 기호로 64자 이내입니다."
                    if key == "employee_no"
                    else "이름과 소속을 80자 이내로 입력해 주세요."
                )
            except HTTPException as exc:
                if exc.status_code != 422:
                    raise
                item["error"] = exc.detail
            else:
                ready.append((person, answers))
    return items, ready


def confirm(ctx, data, accepted, expires):
    review = [
        str(ctx.org),
        str(ctx.actor),
        expires,
        data.model_dump(mode="json", exclude={"approval"}),
        accepted,
    ]
    return str(expires) + "." + ctx.cfg.mac("directory-import", canonical(review)).hex()


@router.post("/people/import")
def import_people(data: Batch, ctx: Admin = Depends(admin)):
    ctx.owner()
    ctx.contract.require("people")
    site = ctx.allow_site(data.site_id)
    if not ctx.workplace(site, lock=data.approval is not None)["enabled"]:
        raise HTTPException(409, "운영 중인 사업장을 선택해 주세요.")
    if data.starts >= data.ends or data.ends <= epoch():
        raise HTTPException(422, "이용 기간과 종료일을 확인해 주세요.")
    form = site_form(ctx, site, "signup")
    if data.revision != form["revision"]:
        raise HTTPException(409, "가입 항목이 바뀌었습니다. 새 양식을 받아 주세요.")
    items, ready = preview(ctx, data, form)
    accepted = [r["line"] for r in items if not r["error"]]
    if not data.approval:
        return {
            "items": items,
            "valid": len(ready),
            "approval": confirm(ctx, data, accepted, epoch() + 900) if ready else None,
        }
    expires = int(data.approval.split(".")[0])
    if (
        not ready
        or expires <= epoch()
        or not hmac.compare_digest(data.approval, confirm(ctx, data, accepted, expires))
    ):
        raise HTTPException(
            409, "미리보기 시간이 지났거나 등록 대상이 바뀌었습니다. 명단을 다시 확인해 주세요."
        )

    # One request transaction. Conflicting inserts roll back all rows so the
    # review never silently becomes a different batch.
    for person, answers in sorted(ready, key=lambda row: row[0].employee_no):
        ref = ctx.conn.execute(
            """INSERT INTO users(org_id,name,employee_no,affiliation,enabled)
               VALUES (%s,%s,%s,%s,true) ON CONFLICT (org_id,employee_no) DO NOTHING RETURNING id""",
            (ctx.org, person.name, person.employee_no, person.affiliation),
        ).fetchone()
        if not ref:
            raise HTTPException(409, "이미 등록된 번호가 있습니다. 명단을 다시 확인해 주세요.")
        ctx.conn.execute(
            """INSERT INTO access_permissions(org_id,site_id,user_id,enabled,starts,ends,service_only)
               VALUES (%s,%s,%s,false,%s,%s,true)""",
            (ctx.org, site, ref["id"], data.starts, data.ends),
        )
        store_signup(ctx, site, ref["id"], answers)
        ctx.audit("person.imported", ref["id"], site)
    ctx.bump(site)
    return {"created": len(ready)}
