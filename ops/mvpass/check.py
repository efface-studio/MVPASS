"""Read-only smoke checks for the local gateway or public HTTPS host."""

import argparse
import http.client
from contextlib import closing


def inspect(host: str, path: str, expected: int, *, local: bool, plain=False):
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
        conn.request("GET", path, headers=headers)
        response = conn.getresponse()
        content = response.read()
        if response.status != expected:
            raise RuntimeError(f"{host}{path} 응답 {response.status}, 예상 {expected}")
        if plain and response.getheader("Location") != f"https://{host}{path}":
            raise RuntimeError("HTTPS 전환 주소를 확인하세요.")
        page = expected == 200 and path in (
            "/",
            "/home",
            "/pricing",
            "/admin",
            "/apply",
        )
        policy = response.getheader("Content-Security-Policy", "")
        if page and (b"MovePass" not in content or "nonce-" not in policy):
            raise RuntimeError(f"{host}{path} 문서와 콘텐츠 보안 정책을 확인하세요.")
        if expected == 401 and "no-store" not in response.getheader(
            "Cache-Control", ""
        ):
            raise RuntimeError("인증 응답에 캐시 방지 설정이 필요합니다.")
        print(host, path, response.status)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--local", action="store_true", help="Mac의 로컬 게이트웨이만 검사"
    )
    parser.add_argument("--www", action="store_true", help="www 공개 주소도 검사")
    options = parser.parse_args()
    host = "mvpass.kr"
    for path in (
        "/",
        "/home",
        "/pricing",
        "/admin",
        "/apply",
        "/mvpass.svg",
        "/product/reception.webp",
    ):
        inspect(host, path, 200, local=options.local)
    inspect(host, "/pricing", 308, local=options.local, plain=True)
    inspect(host, "/v1/admin/me", 401, local=options.local)
    for path in ("/healthz", "/v1/device/sync"):
        inspect(host, path, 404, local=options.local)
    if options.local:
        inspect("unconfigured.invalid", "/", 404, local=True)
    if options.www:
        inspect("www.mvpass.kr", "/", 200, local=options.local)
        inspect("www.mvpass.kr", "/admin", 308, local=options.local)


if __name__ == "__main__":
    main()
