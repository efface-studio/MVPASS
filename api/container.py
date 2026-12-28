"""Keep the database owner's credentials outside the web and API containers."""

import os
import sys
from pathlib import Path
from urllib.parse import quote


def secret(name: str) -> str:
    value = (Path("/run/secrets") / name).read_text().strip()
    if not value:
        raise RuntimeError(f"비어 있는 설정 파일을 확인하세요. {name}")
    return value


def main() -> None:
    command = sys.argv[1:]
    if not command:
        raise SystemExit("실행할 명령이 필요합니다")
    password = quote(secret("db_app"), safe="")
    os.environ["FP_DATABASE_URL"] = f"postgresql://facepass_app:{password}@db:5432/mvpass"
    devices = command == ["devices"]
    if not devices:
        control = quote(secret("db_control"), safe="")
        os.environ["FP_CONTROL_URL"] = f"postgresql://facepass_control:{control}@db:5432/mvpass"
    if command[0] in {"migrate", "admin", "platform", "operator-recovery"}:
        owner = quote(secret("db_owner"), safe="")
        os.environ["FP_ADMIN_URL"] = f"postgresql://postgres:{owner}@db:5432/mvpass"
    else:
        os.environ["FP_SIGNER"] = secret("signer")
        os.environ["FP_MASTER_KEY"] = secret("master")
    if command == ["serve"]:
        os.environ["FP_INSTALL_DIR"] = "/srv/mvpass/apps"
    if devices or command == ["serve"]:
        import uvicorn

        uvicorn.run(
            "facepass.device_server:gateway" if devices else "facepass.main:app",
            host="0.0.0.0",
            port=8000,
            proxy_headers=False,
            access_log=False,
            limit_concurrency=48,
        )
    else:
        from facepass.manage import main as manage

        manage()


if __name__ == "__main__":
    main()
