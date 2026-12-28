"""Export only anonymous public documents from the running MovePass release."""
import http.client
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent
PAGES = ("/", "/home", "/pricing", "/contact", "/guide", "/guide/entry-exit",
         "/guide/reports", "/guide/qr-attendance", "/guide/youth-center",
         "/policies", "/policies/privacy", "/policies/terms", "/policies/cookies", "/policies/face")
LOCALES = ("/en", "/zh", "/ja")
PAGES += tuple(lang + path.rstrip("/") for lang in LOCALES for path in PAGES if path != "/home")
LOCAL = os.environ.get("MVPASS_PUBLIC_DIR")
FILES = ("robots.txt", "sitemap.xml", "llms.txt", "icon.svg", "favicon.ico", "apple-icon.png")
OFFLINE_FILES = ("offline-init.js", "offline-worker.js")
OFFLINE_TAG = '<script async src="/offline-init.js"></script>'
MARKER = "__MVPASS_REQUEST_NONCE__"


def read(path, windows=False):
    # Force metadata into the initial head, including for link preview bots.
    agent = "Mozilla/5.0 " + ("(Windows NT 10.0; Win64; x64) " if windows else "") + "Twitterbot"
    conn = http.client.HTTPConnection("127.0.0.1", int(os.environ.get("MVPASS_PUBLIC_PORT", "3418")), timeout=20)
    try:
        conn.request("GET", path, headers={"Host": "mvpass.kr", "User-Agent": agent})
        response = conn.getresponse()
        body = response.read()
        if response.status != 200 or response.getheader("Set-Cookie") or not body:
            raise RuntimeError("Unexpected response for " + path)
        return body, response.getheader("Content-Security-Policy", ""), response.getheader("Link", "")
    finally:
        conn.close()


def render(path, windows=False):
    body, policy, links = read(path, windows)
    html = body.decode()
    nonce = re.search(r"'nonce-([a-zA-Z0-9+/=]+)'", policy)
    canonical = "" if path in ("/", "/home") else path
    head = html.partition("</head>")[0]
    if (not nonce or nonce[1] not in html or MARKER in html
            or 'href="https://mvpass.kr' + canonical + '"' not in head
            or 'application/ld+json' not in html
            or ('data-os="windows"' in html) != windows):
        raise RuntimeError("Invalid document or policy for " + path)
    page = {"html": html.replace(nonce[1], MARKER), "policy": policy.replace(nonce[1], MARKER)}
    # Next sends the font hint as a response header, outside the exported HTML.
    # Rebuild only the same-origin font hint, never forward arbitrary Link values.
    font = re.search(r'<(/fonts/MovePassHome\.woff2(?:\?v=[a-zA-Z0-9_-]+)?)>;\s*rel=preload\b', links)
    styles = re.findall(r'<link rel="stylesheet" href="(/_next/static/css/[a-zA-Z0-9_-]+\.css)"', head)
    hints = [f"<{url}>; rel=preload; as=style" for url in styles]
    # On the landing page the hero photo is the largest paint. Let the
    # stylesheet request its font after the responsive picture has started.
    if font and path not in ("/", "/home", *LOCALES):
        hints.append(f'<{font[1]}>; rel=preload; as=font; type="font/woff2"; crossorigin; fetchpriority=low')
    page["preload"] = ", ".join(hints)
    return page


def retain_previous(previous, out):
    # During propagation, clients may still request files from the last HTML.
    # Keep its fingerprinted references and deferred numeric chunks for one release.
    source = previous / "assets" / "_next" / "static"
    old_pages = json.loads((previous / "pages.json").read_text())
    retained = previous / "retained.json"
    exclude = set(json.loads(retained.read_text())) if retained.exists() else set()
    files = {unquote(url) for page in old_pages.values() for kind in ("html", "windows")
             for url in re.findall(r'(?:href|src)="/_next/static/([^"?]+)', page.get(kind, ""))}
    files.update("chunks/" + f.name for f in (source / "chunks").glob("*.js")
                 if re.fullmatch(r"\d+[.-][0-9a-f]{16}\.js", f.name))
    copied = []
    for name in sorted(files - exclude):
        if not re.fullmatch(r"(?:chunks|css)/[a-zA-Z0-9_./\[\]-]*[0-9a-f]{16}\.(?:css|js)", name):
            continue
        src = source / name
        dst = out / "assets" / "_next" / "static" / name
        if ".." in src.parts or src.is_symlink() or not src.resolve().is_relative_to(source.resolve()):
            raise RuntimeError("Invalid previous asset path")
        if dst.exists():
            if src.read_bytes() != dst.read_bytes():
                raise RuntimeError("Conflicting fingerprinted asset " + name)
            continue
        dst.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(src, dst)
        copied.append(name)
    # This bookkeeping stays outside the uploaded asset directory.
    (out / "retained.json").write_text(json.dumps(copied))
    print(len(copied), "previous public dependencies retained")


def build(out):
    assets = out / "assets"
    docker = ["docker", "--context", "orbstack"]
    container = "" if LOCAL else subprocess.check_output(docker + ["inspect", "--format", "{{.Id}}", "mvpass-web-1"],
                                        text=True).strip()
    # Only publicly served static directories. No server bundle, environment or DB.
    for folder in ("product", "fonts", "catalog", "mvpass.svg", "_next/static"):
        source = ".next/static" if folder == "_next/static" else "public/" + folder
        target = assets / folder
        target.parent.mkdir(exist_ok=True, parents=True)
        if LOCAL:
            src = Path(LOCAL) / source
            if src.is_dir():
                shutil.copytree(src, target, symlinks=True)
            else:
                shutil.copyfile(src, target)
            continue
        subprocess.run(docker + ["cp", container + ":/app/" + source, str(target)], check=True)
    # Rendering the error screen never requires a second fetch. The optional
    # registration script prepares future offline visits.
    # Keep standalone error HTML out of the public asset list and the sitemap.
    errors = {}
    with tempfile.TemporaryDirectory(dir=out.parent) as recovery:
        if LOCAL:
            base = Path(LOCAL) / ".next/recovery"
        else:
            base = Path(recovery) / "recovery"
            subprocess.run(docker + ["cp", container + ":/app/.next/recovery", str(base)], check=True)
        for script in OFFLINE_FILES:
            shutil.copyfile(base / script, assets / script)
        for lang in ("ko", "en", "zh", "ja"):
            statuses = (404, 500, 502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530) if lang == "ko" else (404, 500)
            for status in statuses:
                key = f"{lang}-{status}"
                document = (base / f"{key}.html").read_text(encoding="utf-8")
                if (document.count(OFFLINE_TAG) != 1 or "<script" in document.replace(OFFLINE_TAG, "")
                        or f'data-status="{status}"' not in document
                        or f'<html lang="{lang}">' not in document or 'content="noindex,nofollow"' not in document):
                    raise RuntimeError("Invalid error document " + key)
                errors[key] = document
    (out / "errors.json").write_text(json.dumps(errors, ensure_ascii=False))
    for name in FILES:
        (assets / name).write_bytes(read("/" + name)[0])
    pages = {path: render(path) for path in PAGES}
    for path in ("/", "/home", *LOCALES):
        pages[path]["windows"] = render(path, True)["html"]
    for page in pages.values():
        for url in re.findall(r'(?:href|src)="(/_next/static/[^"?]+)', page["html"]):
            if not (assets / unquote(url[1:])).is_file():
                raise RuntimeError("Missing static dependency " + url)
    previous = os.environ.get("MVPASS_PREVIOUS_PUBLIC_BUILD")
    if previous:
        retain_previous(Path(previous), out)
    if any(p.is_symlink() or p.suffix in (".map", ".env", ".pem") for p in assets.rglob("*")):
        raise RuntimeError("Unexpected asset in public files")
    (assets / "_headers").write_text("""/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Strict-Transport-Security: max-age=86400
  X-MovePass-Source: cloudflare
/product/*
  Cache-Control: public, max-age=3600
/fonts/MovePassHome.woff2
  Cache-Control: public, max-age=86400
/mvpass.svg
  Cache-Control: public, max-age=86400
/_next/static/*
  Cache-Control: public, max-age=31536000, immutable
""" + "".join(f"""/{script}
  Cache-Control: no-store, no-transform
  Content-Security-Policy: default-src 'none'; connect-src 'self'
  X-Robots-Tag: noindex
""" for script in OFFLINE_FILES))
    if not LOCAL and subprocess.check_output(docker + ["inspect", "--format", "{{.Id}}", "mvpass-web-1"],
                               text=True).strip() != container:
        raise RuntimeError("Web release changed during export")
    (out / "pages.json").write_text(json.dumps(pages, ensure_ascii=False))
    print(len(pages), "public pages,", sum(p.is_file() for p in assets.rglob("*")), "assets")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        output = Path(tmp) / "build"
        build(output)
        if (ROOT / "build").exists():
            shutil.rmtree(ROOT / "build")
        output.rename(ROOT / "build")
