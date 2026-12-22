"""Save only a dedicated connector token. Never run a pasted shell command."""

import base64
import getpass
import json
import os
import re
import sys
from pathlib import Path
from uuid import UUID


def main() -> None:
    folder = Path(
        os.getenv(
            "MVPASS_SECRETS_DIR",
            Path.home() / "Library" / "Application Support" / "MovePass" / "Production",
        )
    )
    if not sys.stdin.isatty() or not (folder / "master").is_file():
        raise SystemExit("전용 터미널에서 초기 설정 후 실행하세요.")
    if (
        folder.is_symlink()
        or folder.stat().st_uid != os.getuid()
        or folder.stat().st_mode & 0o077
    ):
        raise SystemExit("현재 사용자 전용 폴더가 필요합니다.")
    if (folder / "tunnel").exists():
        raise SystemExit("이미 설정된 연결 정보가 있습니다.")
    data = getpass.getpass("MovePass Cloudflare Tunnel token (hidden): ").strip()
    try:
        if not re.fullmatch(r"[A-Za-z0-9+/=_-]{60,2048}", data):
            raise ValueError
        token = json.loads(base64.b64decode(data, validate=True))
        if (
            not re.fullmatch(r"[a-z0-9]{32}", token["a"])
            or not UUID(token["t"])
            or not token["s"]
        ):
            raise ValueError
    except (ValueError, TypeError, KeyError):
        raise SystemExit("Cloudflare 커넥터 전용 토큰을 확인하세요.") from None
    os.umask(0o077)
    with (folder / "tunnel").open("x", encoding="ascii") as stream:
        stream.write(data)
    print("MovePass connector configured.")


if __name__ == "__main__":
    main()
