"""Explicit operator approval of paired MovePass and MoveFace installations."""

from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from pydantic import field_validator

from . import sheets
from .platform_console import Operator, operator
from .schema import Data, Digest
from .tenant_address import kiosk_term

router = APIRouter(prefix="/v1/platform/face-approvals", tags=["얼굴인식 기기 승인"])
Status = Literal["pending", "changed", "active", "expired", "stopped", "unavailable"]


class Target(Data):
    site_id: UUID
    revision: Digest


class Approve(Target):
    action: Literal["approve"]
    valid_through: date
    camera: Literal["depth", "rgb_challenge_v1"] = "depth"

    @field_validator("valid_through", mode="before")
    @classmethod
    def calendar_date(cls, value):
        if not isinstance(value, str) or len(value) != 10 or value[4] != "-" or value[7] != "-":
            raise ValueError("한국 시간 기준 만료일을 입력하세요.")
        return date.fromisoformat(value)


class Stop(Target):
    action: Literal["stop"]


@router.get("")
def devices(
    device_id: UUID | None = None,
    org_id: UUID | None = None,
    status: Status | None = None,
    q: str = Query("", max_length=100, pattern=r"^[^\x00-\x1f\x7f]*$"),
    excel: bool = False,
    offset: int = Query(0, ge=0, le=10000000),
    ctx: Operator = Depends(operator),
):
    params = dict(
        org=org_id,
        device=device_id,
        status=status,
        term=q.strip(),
        account=kiosk_term(q),
        offset=0 if excel else offset,
        limit=sheets.FETCH_ROWS if excel else 25,
    )
    condition = """
        FROM control.face_devices JOIN (SELECT id AS org_id,kiosk_code FROM fp.organizations) codes USING(org_id)
        WHERE (%(org)s::uuid IS NULL OR org_id=%(org)s)
          AND (%(device)s::uuid IS NULL OR device_id=%(device)s)
          AND (%(status)s::text IS NULL OR status=%(status)s)
          AND (%(term)s='' OR slug=%(account)s
               OR strpos(kiosk_code||'.'||login,%(account)s)>0 OR strpos(lower(concat_ws(' ',organization,site,device,
                   slug,kiosk_code||'.'||login,regexp_replace(app_version,'^moveface-','','i'),
                   CASE WHEN moveface THEN '출석 미기록' ELSE '무브패스' END,
                   CASE camera WHEN 'rgb_challenge_v1' THEN 'RGB 일반 카메라 동작 확인 시험'
                        WHEN 'depth' THEN 'TrueDepth 깊이' END,
                   CASE platform WHEN 'android' THEN 'Android 안드로이드'
                        WHEN 'ipados' THEN 'iPadOS 아이패드' ELSE 'iOS iPhone 아이폰' END)),
                   lower(%(term)s))>0)"""
    dates = ctx.conn.execute("SELECT today,latest FROM control.face_dates").fetchone()
    total = ctx.conn.execute("SELECT count(*) AS n" + condition, params).fetchone()["n"]
    rows = ctx.conn.execute(
        "SELECT *"
        + condition
        + """
        ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'changed' THEN 1
            WHEN 'expired' THEN 2 WHEN 'active' THEN 3 WHEN 'stopped' THEN 4 ELSE 5 END,
            last_seen DESC NULLS LAST,org_id,device_id LIMIT %(limit)s OFFSET %(offset)s""",
        params,
    ).fetchall()
    if excel:
        return sheets.operator_file(ctx, "approvals", rows, org_id=org_id)
    return {**dates, "items": rows, "total": total}


@router.put("/{org_id}/{device_id}")
def change(
    org_id: UUID,
    device_id: UUID,
    data: Approve | Stop = Body(discriminator="action"),
    ctx: Operator = Depends(operator),
):
    result = ctx.conn.execute(
        "SELECT control.change_face_device(%s,%s,%s,%s,%s,%s,%s) AS operation",
        (
            ctx.id,
            org_id,
            data.site_id,
            device_id,
            data.revision,
            data.valid_through if isinstance(data, Approve) else None,
            data.camera if isinstance(data, Approve) else None,
        ),
    ).fetchone()["operation"]
    if result == "missing":
        raise HTTPException(404, "기관과 연결된 기기를 찾을 수 없습니다.")
    if result == "denied":
        raise HTTPException(403, "운영자 계정을 확인하세요.")
    if result == "date":
        raise HTTPException(422, "오늘부터 최대 10년 이내의 만료일을 선택하세요.")
    if result == "camera":
        raise HTTPException(409, "기기에서 사용하는 카메라와 인증 방식을 다시 확인하세요.")
    if result == "blocked":
        raise HTTPException(409, "승인할 수 없는 기기입니다. 연결 상태와 기관 설정을 확인하세요.")
    if result == "unchanged":
        raise HTTPException(409, "기존 만료일과 다른 날짜를 선택하세요.")
    if result == "stale":
        raise HTTPException(
            409, "기기 정보나 승인 상태가 바뀌었습니다. 목록을 새로고침하고 다시 확인하세요."
        )
    return {"action": result}
