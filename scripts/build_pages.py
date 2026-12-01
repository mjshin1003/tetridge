"""Build only public website assets for GitHub Pages, with no dependencies."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
import re
import shutil
import tempfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT=Path(__file__).resolve().parents[1]
OUTPUT=ROOT/"_site"
PUBLIC_SUFFIXES={".html",".css",".js"}
ASSET_SUFFIXES={".svg",".wav",".txt",".md"}
SECRET_PATTERNS={
    "private key":r"-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----",
    "GitHub token":r"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b",
    "cloud credential":r"\b(?:AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z0-9_-]{30,}|sk-[A-Za-z0-9_-]{24,})\b",
    "literal secret":r"(?i)\b(?:api[_-]?key|api[_-]?secret|password|client[_-]?secret|access[_-]?token)\b\s*[:=]\s*[\"'][^\"'\r\n]{8,}[\"']",
}

def online_redirect():
    config_path=ROOT/"deployment.json"
    config=json.loads(config_path.read_text(encoding="utf-8")) if config_path.exists() else {}
    address=os.environ.get("TETRIDGE_ONLINE_URL",config.get("online_url"," ")).strip()
    if not address:return ""
    url=urlsplit(address)
    if (url.scheme!="https" or not url.hostname or url.username or url.password
            or url.path not in {"","/"} or url.query or url.fragment
            or url.hostname=="localhost.run" or url.hostname.endswith(".localhost.run")):
        raise SystemExit("Online server must be an HTTPS origin without credentials, a path, query or fragment.")
    # Redirect only the online game. Its API, WebSocket and SSE remain same-origin.
    target=json.dumps(address.rstrip("/")+"/game.html").replace("<","\\u003c")
    return "<script>"+f"""(() => {{
      const query = new URLSearchParams(location.search);
      if (query.get('mode') !== 'online' && !query.has('room')) return;
      const target = new URL({target});
      if (target.origin === location.origin) return;
      target.search = location.search;
      target.hash = location.hash;
      location.replace(target.href);
    }})();"""+"</script>"

def public_files():
    files=[p for p in ROOT.iterdir() if p.is_file() and p.suffix in PUBLIC_SUFFIXES]
    files += [p for p in (ROOT/"assets").rglob("*") if p.is_file() and p.suffix.lower() in ASSET_SUFFIXES]
    files += [ROOT/"PLANCK-LICENSE.txt"]
    return sorted(files)

class Links(HTMLParser):
    def __init__(self):
        super().__init__();self.links=[]
    def handle_starttag(self,tag,attrs):
        self.links += [value for key,value in attrs if key in {"src","href","poster"} and value]

def validate(files):
    allowed={p.relative_to(ROOT).as_posix() for p in files}
    failures=[]
    for p in files:
        if p.is_symlink():
            failures.append(f"Symbolic link is not a publishable asset: {p.relative_to(ROOT)}")
        if p.suffix not in {".html",".css",".js",".svg",".txt",".md"}:continue
        text=p.read_text(encoding="utf-8")
        for label,pattern in SECRET_PATTERNS.items():
            for found in re.finditer(pattern,text):
                line=text.count("\n",0,found.start())+1
                failures.append(f"Potential {label}: {p.relative_to(ROOT)}:{line} (value hidden)")
        links=[]
        if p.suffix==".html":
            parser=Links();parser.feed(text);links=parser.links
        elif p.suffix==".css":
            links=re.findall(r"url\(\s*[\"']?([^)'\"\s]+)",text)
        for value in links:
            split=urlsplit(value)
            if split.scheme or split.netloc or not split.path:continue
            if split.path.startswith("/"):
                failures.append(f"Root-relative path breaks project Pages: {p.name}: {split.path}")
                continue
            target=(p.parent/unquote(split.path)).resolve()
            if not target.is_relative_to(ROOT) or target.relative_to(ROOT).as_posix() not in allowed:
                failures.append(f"Missing public asset: {p.name}: {split.path}")
    if failures:raise SystemExit("\n".join(failures))
    return allowed

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--check",action="store_true",help="Validate without writing output")
    args=parser.parse_args()
    files=public_files();validate(files)
    redirect=online_redirect()
    print(f"Validated {len(files)} public files: relative links and sensitive-value patterns.")
    if args.check:return
    with tempfile.TemporaryDirectory(prefix="_pages_build_",dir=ROOT) as temporary:
        staging=Path(temporary)
        for source in files:
            target=staging/source.relative_to(ROOT)
            target.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(source,target)
        if redirect:
            game=staging/"game.html"
            game.write_text(game.read_text(encoding="utf-8").replace("</head>",redirect+"</head>",1),encoding="utf-8")
        (staging/".nojekyll").touch()
        manifest={p.relative_to(staging).as_posix():hashlib.sha256(p.read_bytes()).hexdigest()
                  for p in staging.rglob("*") if p.is_file()}
        (staging/"deployment-manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        if OUTPUT.resolve()!=ROOT/"_site" or OUTPUT.is_symlink():
            raise SystemExit("Unsafe Pages output directory")
        if OUTPUT.exists():shutil.rmtree(OUTPUT)
        shutil.copytree(staging,OUTPUT)
    print(f"Pages artifact ready: {OUTPUT}")

if __name__=="__main__":main()
