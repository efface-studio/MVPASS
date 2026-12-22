"""Create isolated, visibly synthetic sample data without provisioning any biometric credentials."""

import hashlib
import os
import random
import secrets
from pathlib import Path
from uuid import uuid4

import psycopg
from psycopg.conninfo import conninfo_to_dict

from facepass.db import bind
from facepass.manage import create_admin, migrate
from facepass.security import Settings, epoch, log_seal


def seed():
    for key in ("FP_ADMIN_URL", "FP_DATABASE_URL"):
        info = conninfo_to_dict(os.environ[key])
        if not info.get("dbname", "").endswith("_demo") or info.get("host") not in {
            "127.0.0.1",
            "localhost",
        }:
            raise RuntimeError("로컬 _demo 데이터베이스에서만 사용할 수 있습니다")
    cfg = Settings.load()
    if cfg.verifier or not cfg.origin.startswith("http://127.0.0.1:"):
        raise RuntimeError("출입 승인이 차단된 로컬 환경만 지원합니다")
    migrate()
    folder = Path(__file__).resolve().parents[2] / ".local"
    folder.mkdir(exist_ok=True, mode=0o700)
    path = folder / "체험-로그인.txt"
    if path.exists():
        raise RuntimeError("기존 체험 계정을 먼저 확인하세요")
    password = secrets.token_urlsafe(20)
    org = create_admin("facepass", "admin", password, name="FacePass 체험 사업장")
    path.touch(mode=0o600, exist_ok=False)
    path.write_text(
        f"FacePass 로컬 체험 전용\n\n{cfg.origin}\n조직 코드  facepass\n계정  admin\n비밀번호  {password}\n\n실제 직원 정보나 생체정보를 입력하지 마세요.\n"
    )
    now = epoch()
    rng = random.Random(175)
    with psycopg.connect(os.environ["FP_ADMIN_URL"]) as db:
        bind(db, org)
        for n, (name, location, doors) in enumerate(
            [
                ("성수 본사", "서울 성동구", ["로비 정문", "연구실 입구", "주차장 연결문"]),
                ("판교 연구소", "경기 성남시", ["연구동 1층", "서버실 앞"]),
                ("마포 센터", "서울 마포구", ["센터 정문"]),
            ]
        ):
            site = uuid4()
            db.execute(
                "INSERT INTO fp.workplaces(org_id,id,name,location) VALUES (%s,%s,%s,%s)",
                (org, site, name, location),
            )
            people = []
            for i in range([24, 16, 8][n]):
                user = uuid4()
                people.append(user)
                db.execute(
                    "INSERT INTO fp.users(org_id,id,name,employee_no) VALUES(%s,%s,%s,%s)",
                    (org, user, f"체험 직원 {n + 1}{i + 1:02}", f"DEMO-{n + 1}{i + 1:02}"),
                )
                db.execute(
                    """INSERT INTO fp.access_permissions(org_id,site_id,user_id,starts,ends)
                            VALUES (%s,%s,%s,%s,%s)""",
                    (org, site, user, now - 7 * 86400, now + 28 * 86400),
                )
            for i, door in enumerate(doors):
                device = uuid4()
                db.execute(
                    """INSERT INTO fp.devices(org_id,site_id,id,name,platform,state,app_version,health,last_seen)
                    VALUES(%s,%s,%s,%s,%s,'paired','0.1.0',%s,to_timestamp(%s))""",
                    (
                        org,
                        site,
                        device,
                        door,
                        "ipados" if i % 2 else "android",
                        "camera" if (i, n) == (1, 1) else "ok",
                        now - 360 * (1 + n + i),
                    ),
                )
                db.execute(
                    "INSERT INTO fp.device_credentials(org_id,site_id,device_id) VALUES (%s,%s,%s)",
                    (org, site, device),
                )
                for _ in range(112):
                    stamp = now - rng.randint(15, 46 * 3600)
                    if rng.random() < 0.6:
                        peak = (
                            (now + 32400) // 86400 * 86400
                            - 32400
                            + 9 * 3600
                            + rng.randint(-4000, 3200)
                        )
                        stamp = peak if peak < now else peak - 86400
                    result = rng.choices(
                        ["approved", "denied", "reported", "unconfirmed"], [85, 9, 5, 1]
                    )[0]
                    reason = {
                        "approved": "matched",
                        "denied": rng.choice(["unknown", "ambiguous", "forbidden", "spoof"]),
                        "reported": "offline",
                        "unconfirmed": "unconfirmed",
                    }[result]
                    event = uuid4()
                    user = rng.choice(people) if result in {"approved", "reported"} else None
                    record = dict(
                        org_id=org,
                        site_id=site,
                        device_id=device,
                        id=event,
                        user_id=user,
                        occurred_at=stamp,
                        mode="offline" if result == "reported" else "online",
                        result=result,
                        reason=reason,
                        version="demo-only",
                        revision=1,
                        lease_id=uuid4(),
                        event_hash=hashlib.sha256(event.bytes).digest(),
                    )
                    record["seal"] = log_seal(cfg, record)
                    db.execute(
                        """INSERT INTO fp.access_logs(org_id,site_id,device_id,id,user_id,occurred_at,mode,result,reason,
                        version,revision,lease_id,event_hash,seal) VALUES (%(org_id)s,%(site_id)s,%(device_id)s,%(id)s,
                        %(user_id)s,%(occurred_at)s,%(mode)s,%(result)s,%(reason)s,%(version)s,%(revision)s,
                        %(lease_id)s,%(event_hash)s,%(seal)s)""",
                        record,
                    )
    print("체험 데이터를 만들었습니다. 로그인 정보는 .local/체험-로그인.txt에서 확인하세요.")


if __name__ == "__main__":
    seed()
