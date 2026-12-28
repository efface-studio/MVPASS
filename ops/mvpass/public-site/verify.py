"""Smoke-test the public worker, without sending credentials or changing state."""
import argparse
import concurrent.futures
import gzip
import re
import urllib.error
import urllib.request
from urllib.parse import urlparse

from build import FILES, LOCALES, OFFLINE_FILES, OFFLINE_TAG, PAGES


def deployment_request(url):
    return urllib.request.Request(url, headers={"User-Agent": "MovePass-Deploy-Check/1.0 (+https://mvpass.kr)"})


def check(url, encoding='identity'):
    request = deployment_request(url)
    request.add_header("Accept-Encoding", encoding)
    with urllib.request.urlopen(request, timeout=18) as response:
        body = response.read()
        headers = response.headers
        if headers.get("X-MovePass-Source") != "cloudflare" or not body:
            raise RuntimeError("Missing Worker response for " + url)
        if headers.get_content_type() == "text/html":
            hints = ", ".join(headers.get_all("Link", []))
            landing = urlparse(url).path in ("/", "/home", *LOCALES)
            font = re.search(r'</fonts/MovePassHome\.woff2(?:\?v=[\w-]+)?>; rel=preload; as=font; type="font/woff2"; crossorigin',
                             hints)
            if bool(font) != (not landing):
                raise RuntimeError("Unexpected font priority on " + url)
            compressed = headers.get("Content-Encoding") == "gzip"
            if compressed != (encoding == "gzip") or "no-transform" not in headers["Cache-Control"]:
                raise RuntimeError("Unexpected HTML encoding or transformation policy on " + url)
            if compressed:
                body = gzip.decompress(body)
            path = urlparse(url).path
            locale = next((lang for lang in LOCALES if path == lang or path.startswith(lang + "/")), "")
            if (landing or path.endswith("/pricing")) and f'href="{locale}/contact"'.encode() not in body:
                raise RuntimeError("Missing inquiry link on " + url)
            if path.endswith("/contact") and not all(
                f'name="{name}"'.encode() in body for name in ("phone", "email", "consent")
            ):
                raise RuntimeError("Incomplete inquiry form on " + url)
            styles = re.findall(rb'<link rel="stylesheet" href="(/_next/static/css/[^"]+)"', body)
            if not styles or any(f"<{path.decode()}>; rel=preload; as=style" not in hints for path in styles):
                raise RuntimeError("Missing stylesheet preload on " + url)
            match = re.search(r"'nonce-([^']+)'", headers["Content-Security-Policy"])
            if (not match or b'src="/offline-init.js"' not in body
                    or "worker-src 'self'" not in headers["Content-Security-Policy"]
                    or b'__MVPASS_REQUEST_NONCE__' in body or
                    b'nonce="' + match[1].encode() + b'"' not in body or
                    b"application/ld+json" not in body or "no-store" not in headers["Cache-Control"]):
                raise RuntimeError("Invalid HTML or CSP on " + url)
            if urlparse(url).hostname in ("mvpass.kr", "www.mvpass.kr") and "noindex" in headers.get("X-Robots-Tag", ""):
                raise RuntimeError("Unexpected noindex on " + url)
            chunks = re.findall(rb'(?:href|src)="(/_next/static/[^"?]+)', body)
            return match[1], {chunk.decode() for chunk in chunks}
        if urlparse(url).path[1:] in OFFLINE_FILES:
            if ("javascript" not in headers.get_content_type()
                    or "no-store" not in headers.get("Cache-Control", "")
                    or "connect-src 'self'" not in headers.get("Content-Security-Policy", "")):
                raise RuntimeError("Invalid offline script policy on " + url)
        if urlparse(url).path.startswith("/_next/static/") and "immutable" not in headers.get("Cache-Control", ""):
            raise RuntimeError("Missing immutable cache policy on " + url)
        if urlparse(url).path.startswith(("/product/", "/fonts/", "/mvpass.svg")):
            ttl = re.search(r"max-age=(\d+)", headers.get("Cache-Control", ""))
            if not ttl or int(ttl[1]) < 3600:
                raise RuntimeError("Missing static cache lifetime on " + url)
        if urlparse(url).path in PAGES:
            raise RuntimeError("Expected HTML for " + url)


def check_missing(origin, locale):
    path = locale + "/unknown-mvpass-page"
    try:
        urllib.request.urlopen(deployment_request(origin + path), timeout=18).close()
    except urllib.error.HTTPError as response:
        with response:
            html = response.read()
            lang = locale[1:] or "ko"
            if (response.code == 404 and response.headers.get_content_type() == "text/html"
                    and response.headers.get("X-MovePass-Source") == "cloudflare"
                    and "no-store" in response.headers.get("Cache-Control", "")
                    and "noindex" in response.headers.get("X-Robots-Tag", "")
                    and "frame-ancestors 'none'" in response.headers.get("Content-Security-Policy", "")
                    and b'data-status="404"' in html and f'<html lang="{lang}">'.encode() in html
                    and html.count(OFFLINE_TAG.encode()) == 1
                    and b"<script" not in html.replace(OFFLINE_TAG.encode(), b"")):
                return
    raise RuntimeError("Unexpected missing page response for " + path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("origin")
    origin = parser.parse_args().origin.rstrip("/")
    urls = [origin + p for p in PAGES] + [origin + "/" + f for f in (*FILES, *OFFLINE_FILES)]
    urls += [origin + "/product/reception.webp", origin + "/mvpass.svg", origin + "/fonts/MovePassHome.woff2",
             origin + "/_next/image?url=%2Fproduct%2Fcheck-in.webp&w=640&q=75", origin + "/"]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(check, urls))
    results.append(check(origin + "/", "gzip"))
    results.append(check(origin + "/", "gzip;q=0"))
    if len({result[0] for result in (results[0], *results[-3:])}) != 4:
        raise RuntimeError("Reused document nonce")
    # During edge propagation HTML and its hashed dependencies may reach
    # different releases. Verify the files referenced by the served HTML.
    chunks = {path for result in results if result for path in result[1]}
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(check, sorted(origin + path for path in chunks)))
    for locale in ("", *LOCALES):
        check_missing(origin, locale)
    print(origin, len(results) + len(chunks) + len(LOCALES) + 1, "checks passed")
