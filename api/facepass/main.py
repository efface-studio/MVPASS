import asyncio
import os
from contextlib import asynccontextmanager, suppress

from cryptography.exceptions import InvalidTag
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from psycopg import Error, IntegrityError
from psycopg_pool import PoolTimeout

from . import (
    admin,
    application_followup,
    application_work,
    applications,
    approvals,
    auth,
    booking_rules,
    call_history,
    center_admin,
    center_expiry,
    center_review,
    center_stats,
    club_attendance,
    club_management,
    clubs,
    desk,
    desk_visits,
    device,
    directory_import,
    face_approvals,
    face_trial,
    forms,
    inquiries,
    insights,
    install,
    ipa_upload,
    local_attendance,
    member_codes,
    member_oauth,
    member_receipts,
    member_recovery,
    members,
    membership,
    menu_counts,
    oauth_clients,
    operations,
    operator_team,
    operators,
    ota,
    ota_control,
    performance,
    platform_console,
    rental_returns,
    rentals,
    reporting,
    resource_changes,
    resource_preview,
    selection_sheets,
    staff_access,
    tenants,
    terminal_members,
    unified_search,
    visit_review,
    visits,
    workspace,
)
from .db import build_pool
from .security import Settings


def create_app(settings: Settings | None = None, *, devices_only=False) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application: FastAPI):
        application.state.settings = settings or Settings.load()
        application.state.pool = build_pool(application.state.settings)
        application.state.control = None
        expiry = None
        try:
            if not devices_only and (url := os.getenv("FP_CONTROL_URL")):
                application.state.control = build_pool(application.state.settings, url)
                expiry = asyncio.create_task(
                    center_expiry.run(application.state.pool, application.state.control)
                )
            yield
        finally:
            if expiry:
                expiry.cancel()
                with suppress(asyncio.CancelledError):
                    await expiry
            if application.state.control:
                application.state.control.close()
            application.state.pool.close()

    app = FastAPI(
        title="MovePass",
        version="1.0.0",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )

    @app.middleware("http")
    async def protect(request: Request, call_next):
        response = await checked(request, call_next)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    async def checked(request: Request, call_next):
        if request.method in ("POST", "PUT", "PATCH"):
            size = request.headers.get("content-length", "")
            if len(size) > 8 or not size.isascii() or not size.isdigit() or int(size) > 131072:
                return JSONResponse({"detail": "요청 크기 오류"}, 413)
            if (
                int(size) > 0
                and request.headers.get("content-type", "").split(";")[0].strip()
                != "application/json"
            ):
                return JSONResponse({"detail": "JSON 요청이 필요합니다"}, 415)
        return await call_next(request)

    @app.exception_handler(RequestValidationError)
    async def bad_input(_: Request, exc: RequestValidationError):
        # FastAPI's default validation detail can include tokens, templates and passwords.
        return JSONResponse({"detail": "항목의 형식과 필수 입력값을 확인해 주세요"}, 422)

    @app.exception_handler(IntegrityError)
    async def duplicate(_: Request, exc: IntegrityError):
        return JSONResponse({"detail": "이미 등록되었거나 연결할 수 없는 정보입니다"}, 409)

    @app.exception_handler(InvalidTag)
    @app.exception_handler(PoolTimeout)
    @app.exception_handler(Error)
    async def unavailable(_: Request, exc: Exception):
        return JSONResponse({"detail": "저장소를 확인하느라 요청을 처리하지 못했습니다"}, 503)

    if devices_only:
        # The listener also restricts method and path before routing.
        for module in (
            device,
            desk,
            face_trial,
            local_attendance,
            operators,
            ota,
            applications,
            terminal_members,
            member_codes,
        ):
            app.include_router(module.router)
        return app

    @app.get("/healthz", tags=["운영"])
    def health(request: Request):
        with request.app.state.pool.connection() as conn:
            conn.execute("SELECT 1 FROM fp.workplaces LIMIT 1")
        return {"status": "ok"}

    for module in (
        auth,
        staff_access,
        admin,
        directory_import,
        center_admin,
        center_review,
        center_stats,
        approvals,
        rental_returns,
        rentals,
        reporting,
        insights,
        clubs,
        club_management,
        club_attendance,
        resource_changes,
        resource_preview,
        desk,
        desk_visits,
        device,
        forms,
        inquiries,
        install,
        ipa_upload,
        face_approvals,
        face_trial,
        local_attendance,
        member_codes,
        member_oauth,
        member_receipts,
        member_recovery,
        members,
        membership,
        menu_counts,
        oauth_clients,
        operations,
        operator_team,
        operators,
        ota,
        ota_control,
        performance,
        platform_console,
        tenants,
        terminal_members,
        unified_search,
        selection_sheets,
        visits,
        call_history,
        visit_review,
        application_followup,
        application_work,
        applications,
        booking_rules,
    ):
        app.include_router(module.router)
    app.include_router(ota.files)
    workspace.include_workspace(app)
    return app


app = create_app()
