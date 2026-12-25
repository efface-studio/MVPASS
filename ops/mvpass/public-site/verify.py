"""Smoke-test the public worker, without sending credentials or changing state."""
import argparse
import concurrent.futures
import re
import urllib.request
from urllib.parse import urlparse
from build import FILES, PAGES


def check(url):
    request = urllib.request.Request(url, headers={"User-Agent": "MovePass-Deploy-Check/1.0 (+https://mvpass.kr)"})
    with urllib.request.urlopen(request, timeout=18) as response:
        body = response.read()
        headers = response.headers
        if headers.get("X-MovePass-Source") != "cloudflare" or not body:
            raise RuntimeError("Missing Worker response for " + url)
        if headers.get_content_type() == "text/html":
            match = re.search(r"'nonce-([^']+)'", headers["Content-Security-Policy"])
            if (not match or b'__MVPASS_REQUEST_NONCE__' in body or
                    b'nonce="' + match[1].encode() + b'"' not in body or
                    b"application/ld+json" not in body or "no-store" not in headers["Cache-Control"]):
                raise RuntimeError("Invalid HTML or CSP on " + url)
            if urlparse(url).hostname in ("mvpass.kr", "www.mvpass.kr") and "noindex" in headers.get("X-Robots-Tag", ""):
                raise RuntimeError("Unexpected noindex on " + url)
            return match[1]
        if urlparse(url).path in PAGES:
            raise RuntimeError("Expected HTML for " + url)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("origin")
    origin = parser.parse_args().origin.rstrip("/")
    urls = [origin + p for p in PAGES] + [origin + "/" + f for f in FILES]
    urls += [origin + "/product/reception.webp", origin + "/mvpass.svg",
             origin + "/_next/image?url=%2Fproduct%2Fcheck-in.webp&w=640&q=75", origin + "/"]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(check, urls))
    if results[0] == results[-1]:
        raise RuntimeError("Reused document nonce")
    print(origin, len(results), "checks passed")
