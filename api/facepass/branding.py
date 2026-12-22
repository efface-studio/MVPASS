"""Small, tenant-scoped public artwork shared by the web and enrolled kiosks."""

from io import BytesIO
from uuid import UUID

from fastapi import HTTPException
from PIL import Image
from psycopg import Connection
from pydantic import Field

from .schema import Data
from .security import b64, decode


class BrandVersion(Data):
    revision: int = Field(ge=0, le=2147483647, strict=True)


class BrandChange(BrandVersion):
    accent: str | None = Field(pattern=r"^#[0-9A-Fa-f]{6}$")
    # Absent keeps the current logo, explicit null removes it.
    logo: str | None = Field(default=None, max_length=120000, repr=False)


def normalize_logo(value: str) -> bytes:
    try:
        with Image.open(BytesIO(decode(value)), formats=("PNG", "JPEG", "WEBP")) as original:
            if (
                not 1 <= original.width <= 1600
                or not 1 <= original.height <= 1600
                or getattr(original, "is_animated", False)
            ):
                raise ValueError()
            image = original.convert("RGBA")
            image.info.clear()
            if not image.getbbox():
                raise ValueError()
            for width in (720, 600, 480, 360, 300, 240):
                image.thumbnail((width, width // 3), Image.Resampling.LANCZOS)
                buffer = BytesIO()
                image.save(buffer, format="PNG")
                if buffer.tell() <= 49152:
                    return buffer.getvalue()
    except (Image.DecompressionBombError, ValueError, SyntaxError, OSError, OverflowError):
        pass
    raise HTTPException(422, "정지된 PNG, JPG 또는 WebP 로고를 확인해 주세요.")


def current(conn: Connection, org: UUID) -> dict:
    row = conn.execute(
        "SELECT revision,accent,logo FROM organization_branding WHERE org_id=%s", (org,)
    ).fetchone()
    if not row:
        return {"revision": 0, "accent": None, "logo": None}
    if row["logo"]:
        row["logo"] = b64(row["logo"])
    return row


def public_brand(conn: Connection, org: UUID) -> dict:
    row = current(conn, org)
    return {"branding": row} if row["accent"] or row["logo"] else {}


def update(conn: Connection, org: UUID, change: BrandChange) -> dict:
    accent = change.accent.upper() if change.accent else None
    image = normalize_logo(change.logo) if change.logo is not None else None
    if change.revision == 0:
        result = conn.execute(
            """INSERT INTO organization_branding(org_id,accent,logo) VALUES(%s,%s,%s)
            ON CONFLICT(org_id) DO NOTHING""",
            (org, accent, image),
        )
    else:
        result = conn.execute(
            """UPDATE organization_branding SET accent=%s,logo=CASE WHEN %s THEN %s ELSE logo END,
               revision=revision+1 WHERE org_id=%s AND revision=%s""",
            (accent, "logo" in change.model_fields_set, image, org, change.revision),
        )
    if not result.rowcount:
        raise HTTPException(409, "로고 또는 강조색을 다른 사용자가 변경했습니다. 다시 불러와 주세요.")
    return current(conn, org)
