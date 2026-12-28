"""Read-only smoke checks for the local gateway or public HTTPS host."""

import argparse
import http.client
import re
from contextlib import closing
from pathlib import Path

PLATFORM = "admin.mvpass.kr"
DEVICES = "devices.mvpass.kr"
TENANT = re.compile(r"[a-z0-9가-힣](?:[a-z0-9가-힣-]{0,61}[a-z0-9가-힣])?")
GUIDES = (
    "/guide/qr-attendance",
    "/guide/entry-exit",
    "/guide/youth-center",
    "/guide/reports",
)

PUBLIC_DOCS = ("/", "/home", "/pricing", "/contact", "/guide", *GUIDES, "/policies")
LOCALIZED_DOCS = tuple(
    "/" + lang + path
    for lang in ("en", "zh", "ja")
    for path in ("", "/contact", "/policies/privacy")
)


def tenant_host(value: str) -> str:
    """Restrict optional checks to a single organization label on our own domain."""
    slug = value.strip().lower()
    error = "등록한 기관의 주소 앞부분만 입력하세요."
    if not TENANT.fullmatch(slug):
        raise argparse.ArgumentTypeError(error)
    try:
        label = slug.encode("idna")
        name = label.decode("idna")
    except UnicodeError as exc:
        raise argparse.ArgumentTypeError(error) from exc
    if not TENANT.fullmatch(name) or name in {"admin", "www", "api", "devices", "mail"}:
        raise argparse.ArgumentTypeError(error)
    return label.decode("ascii") + ".mvpass.kr"


def inspect(
    host: str, path: str, expected: int, *, local: bool, plain=False, post=False
):
    if local:
        conn = http.client.HTTPConnection("127.0.0.1", 3418, timeout=10)
    elif plain:
        conn = http.client.HTTPConnection(host, timeout=10)
    else:
        conn = http.client.HTTPSConnection(host, timeout=10)
    with closing(conn):
        headers = {"Host": host}
        if local and plain:
            headers["X-Forwarded-Proto"] = "http"
        if post:
            headers["Content-Type"] = "application/json"
            conn.request("POST", path, body=b"{}", headers=headers)
        else:
            conn.request("GET", path, headers=headers)
        response = conn.getresponse()
        content = response.read()
        if path.startswith("/v1/") and b'class="mp-recovery"' in content:
            raise RuntimeError("API 오류를 문서로 변경하면 안 됩니다.")
        if host == "not-registered-mvpass-qa.mvpass.kr" and path in ("/", "/admin", "/install"):
            if (b'data-context="tenant"' not in content or b'data-status="404"' not in content
                    or b'/_recovery/visit.js' not in content
                    or "text/html" not in response.getheader("Content-Type", "")
                    or "noindex" not in response.getheader("X-Robots-Tag", "")
                    or "no-store" not in response.getheader("Cache-Control", "")):
                raise RuntimeError("미등록 기관 안내 및 캐시·검색 제외 정책을 확인하세요.")
        if host == PLATFORM and path == "/contact" and b'data-context="page"' not in content:
            raise RuntimeError("운영자 오류 화면을 확인하세요.")
        proof = re.fullmatch(r"/([a-f0-9]{32})\.txt", path)
        label = "IndexNow 확인 파일" if proof else path
        if response.status != expected:
            raise RuntimeError(
                f"{host} {label} 응답 {response.status}, 예상 {expected}"
            )
        if (
            proof
            and expected == 200
            and (
                content != proof[1].encode("ascii")
                or not response.getheader("Content-Type", "").startswith("text/plain")
                or "noindex" not in response.getheader("X-Robots-Tag", "")
                or "no-store" not in response.getheader("Cache-Control", "")
            )
        ):
            raise RuntimeError("IndexNow 확인 파일의 내용과 응답 헤더를 확인하세요.")
        if plain and response.getheader("Location") != f"https://{host}{path}":
            raise RuntimeError("HTTPS 전환 주소를 확인하세요.")
        page = expected == 200 and path in (
            *PUBLIC_DOCS,
            *LOCALIZED_DOCS,
            "/admin",
            "/apply",
            "/install",
        )
        policy = response.getheader("Content-Security-Policy", "")
        brand = b"MVPASS" if host == PLATFORM else b"MovePass"
        if page and (brand not in content or "nonce-" not in policy):
            raise RuntimeError(f"{host}{path} 문서와 콘텐츠 보안 정책을 확인하세요.")
        primary = host in {"mvpass.kr", "www.mvpass.kr"}
        public_doc = (
            page and primary and path in (*PUBLIC_DOCS, *LOCALIZED_DOCS)
        )
        if page:
            directives = {
                p.strip().lower()
                for p in response.getheader("Cache-Control", "").split(",")
            }
            if (
                "no-transform" not in directives
                or b"static.cloudflareinsights.com/beacon" in content
            ):
                raise RuntimeError(f"{host}{path} HTML 자동 변환 여부를 확인하세요.")
            if not public_doc and "no-store" not in directives:
                raise RuntimeError(
                    f"{host}{path} 비공개 문서의 캐시 방지를 확인하세요."
                )
        if expected == 200 and path in ("/offline-init.js", "/offline-worker.js"):
            if ("javascript" not in response.getheader("Content-Type", "")
                    or "no-store" not in response.getheader("Cache-Control", "")
                    or "connect-src 'self'" not in policy or not content):
                raise RuntimeError(f"{host}{path} 오프라인 안내 파일을 확인하세요.")
        if page and (local or not public_doc) and (
            b'src="/offline-init.js"' not in content or "worker-src 'self'" not in policy
        ):
            raise RuntimeError(f"{host}{path} 오프라인 안내 등록을 확인하세요.")
        if public_doc:
            if path in ("/", "/home", "/pricing") and b'href="/contact"' not in content:
                raise RuntimeError(f"{host}{path} 도입 문의 링크 누락")
            if path.endswith("/contact") and not all(
                f'name="{name}"'.encode() in content for name in ("phone", "email", "consent")
            ):
                raise RuntimeError(f"{host}{path} 문의 양식의 필수 입력란 누락")
            canonical = "" if path in ("/", "/home") else path
            link = f'<link rel="canonical" href="https://mvpass.kr{canonical}"'
            if link.encode() not in content or b"application/ld+json" not in content:
                raise RuntimeError(f"{host}{path} 대표 URL 또는 구조화 정보 오류")
            if (
                b'href="mailto:contact@efface.dev' not in content
                or b"/cdn-cgi/l/email-protection" in content
                or b"email-decode.min.js" in content
            ):
                raise RuntimeError(
                    f"{host}{path} 문의 링크 또는 HTML 변환 방지 설정 오류"
                )
        if (
            (
                host in {PLATFORM, DEVICES}
                or (page and not public_doc)
                or path in ("/admin", "/apply", "/v1/admin/me")
            )
            and expected != 308
            and "noindex" not in response.getheader("X-Robots-Tag", "")
        ):
            raise RuntimeError("비공개 경로의 색인 제외를 확인하세요.")
        if (
            host != PLATFORM
            and path == "/robots.txt"
            and b"Sitemap: https://mvpass.kr/sitemap.xml" not in content
        ):
            raise RuntimeError("robots.txt에 사이트맵이 없습니다.")
        if path == "/sitemap.xml" and any(
            f"<loc>https://mvpass.kr{uri}</loc>".encode() not in content
            for uri in ("/guide", *GUIDES)
        ):
            raise RuntimeError("사이트맵에서 가이드를 찾을 수 없습니다.")
        if expected in (401, 422) and "no-store" not in response.getheader(
            "Cache-Control", ""
        ):
            raise RuntimeError("인증 응답에 캐시 방지 설정이 필요합니다.")
        print(host, label, response.status)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--local", action="store_true", help="Mac의 로컬 게이트웨이만 검사"
    )
    parser.add_argument("--www", action="store_true", help="www 공개 주소도 검사")
    parser.add_argument(
        "--tenant",
        type=tenant_host,
        action="append",
        default=[],
        metavar="SLUG",
        help="등록된 기관의 회원 웹, 관리자, 신청, 설치 문서를 확인합니다. 반복 지정 가능",
    )
    parser.add_argument(
        "--indexnow-env",
        type=Path,
        metavar="FILE",
        help="IndexNow 전용 설정 파일로 공개 여부를 확인합니다. URL을 제출하지 않습니다.",
    )
    options = parser.parse_args()
    host = "mvpass.kr"
    if options.indexnow_env:
        value = options.indexnow_env.read_text(encoding="utf-8").strip()
        proof = re.fullmatch(r"FP_INDEXNOW_PROOF=([a-f0-9]{32})", value)
        if not proof:
            parser.error("IndexNow 전용 설정에 소문자 16진수 32자만 사용하세요.")
        key = proof[1]
        path = f"/{key}.txt"
        other_key = ("1" if key[0] == "0" else "0") + key[1:]
        inspect(host, path, 200, local=options.local)
        inspect(host, f"/{other_key}.txt", 404, local=options.local)
        for private in (PLATFORM, DEVICES, *dict.fromkeys(options.tenant)):
            inspect(private, path, 404, local=options.local)
        if options.www:
            inspect("www.mvpass.kr", path, 404, local=options.local)
    for path in (
        *PUBLIC_DOCS,
        *LOCALIZED_DOCS,
        "/admin",
        "/apply",
        "/robots.txt",
        "/sitemap.xml",
        "/llms.txt",
        "/favicon.ico",
        "/apple-icon.png",
        "/mvpass.svg",
        "/product/reception.webp",
    ):
        inspect(host, path, 200, local=options.local)
    inspect(host, "/pricing", 308, local=options.local, plain=True)
    inspect(host, "/v1/inquiries", 422, local=options.local, post=True)
    inspect(host, "/v1/admin/me", 404, local=options.local)
    inspect(host, "/v1/platform/me", 404, local=options.local)
    inspect(host, "/operator", 404, local=options.local)
    for other in (host, PLATFORM, DEVICES, "not-registered-mvpass-qa.mvpass.kr"):
        inspect(other, "/install", 404, local=options.local)
    inspect(PLATFORM, "/", 200, local=options.local)
    inspect(PLATFORM, "/", 308, local=options.local, plain=True)
    inspect(PLATFORM, "/v1/platform/me", 401, local=options.local)
    inspect(PLATFORM, "/v1/platform/inquiries", 401, local=options.local)
    inspect(PLATFORM, "/v1/platform/face-approvals", 401, local=options.local)
    workspace = "/v1/platform/organizations/00000000-0000-0000-0000-000000000000/workspace"
    inspect(PLATFORM, workspace, 401, local=options.local, post=True)
    inspect(PLATFORM, workspace + "/people", 401, local=options.local)
    inspect(PLATFORM, "/catalog/dance-studio.webp", 200, local=options.local)
    for private in (PLATFORM, DEVICES, *dict.fromkeys(options.tenant)):
        inspect(private, "/contact", 404, local=options.local)
        inspect(private, "/en/contact", 404, local=options.local)
        inspect(private, "/v1/inquiries", 404, local=options.local, post=True)
    for path in (
        "/admin",
        "/home",
        "/operator",
        "/apply",
        "/v1/admin/me",
        "/v1/device/sync",
    ):
        inspect(PLATFORM, path, 404, local=options.local)
    for path in ("/healthz", "/v1/device/sync"):
        inspect(host, path, 404, local=options.local)
    for path in ("/", "/admin", "/v1/tenant/info", "/v1/platform/me"):
        inspect("not-registered-mvpass-qa.mvpass.kr", path, 404, local=options.local)
    for path in ("/", "/admin", "/healthz", "/v1/device/sync"):
        inspect(DEVICES, path, 404, local=options.local)
    # No credential, no state changes. A missing signature must fail validation.
    inspect(DEVICES, "/v1/device/sync", 422, local=options.local, post=True)
    for path in ("/v1/admin/login", "/v1/platform/login", "/v1/apply/catalog"):
        inspect(DEVICES, path, 404, local=options.local, post=True)
    for other in (host, PLATFORM, "not-registered-mvpass-qa.mvpass.kr"):
        inspect(other, "/v1/device/sync", 404, local=options.local, post=True)
    for script in ("/offline-init.js", "/offline-worker.js"):
        inspect(DEVICES, script, 404, local=options.local)
        for web_host in (PLATFORM, "not-registered-mvpass-qa.mvpass.kr", *dict.fromkeys(options.tenant)):
            inspect(web_host, script, 200, local=options.local)
        if options.local:
            inspect(host, script, 200, local=True)
    for tenant in dict.fromkeys(options.tenant):
        inspect(tenant, "/v1/platform/face-approvals", 404, local=options.local)
        inspect(tenant, workspace + "/people", 404, local=options.local)
        for path in ("/", "/admin", "/apply", "/install"):
            inspect(tenant, path, 200, local=options.local)
    if options.local:
        inspect("unconfigured.invalid", "/", 404, local=True)
    if options.www:
        inspect("www.mvpass.kr", "/", 200, local=options.local)
        inspect("www.mvpass.kr", "/home", 200, local=options.local)
        inspect("www.mvpass.kr", "/admin", 308, local=options.local)


if __name__ == "__main__":
    main()
