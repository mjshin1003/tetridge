"""Run this checkout behind an HTTPS tunnel, or check its online relay."""

from __future__ import annotations

import argparse
import hashlib
import gzip
import json
import os
import queue
import re
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import urllib.error
from pathlib import Path
from urllib.parse import urlsplit

from server import GameServer, Handler, ROOT


def connection_error(exc: Exception) -> str:
    """Describe failures without including credential-bearing request URLs."""
    if isinstance(exc, urllib.error.HTTPError):
        return f"HTTP {exc.code} 응답"
    if isinstance(exc, urllib.error.URLError):
        return connection_error(exc.reason) if isinstance(exc.reason, Exception) else "서버 접속 실패"
    if isinstance(exc, ssl.SSLCertVerificationError):
        return "HTTPS 인증서 확인 실패 (컴퓨터 날짜나 네트워크 인증서 설정을 확인해 주세요)"
    if isinstance(exc, ssl.SSLError):
        return "HTTPS 보안 연결 실패"
    if isinstance(exc, socket.gaierror):
        return "공개 주소의 DNS 조회 실패"
    if isinstance(exc, TimeoutError):
        return "서버 응답 시간 초과 (8초)"
    if isinstance(exc, OSError):
        code = getattr(exc, "winerror", None) or exc.errno
        return f"네트워크 또는 파일 접근 실패 (오류 코드 {code})"
    return type(exc).__name__


def request(base: str, path: str, data: dict | None = None):
    payload = None if data is None else json.dumps(data).encode("utf-8")
    headers = {"Content-Type": "application/json"} if payload is not None else {}
    if payload is None and urlsplit(path).path.endswith((".html", ".js", ".css")):
        headers["Accept-Encoding"] = "gzip"
    try:
        return urllib.request.urlopen(
            urllib.request.Request(base + path, data=payload, headers=headers), timeout=8
        )
    except OSError as exc:
        # In particular, never include the token query parameter from SSE URLs.
        route = urlsplit(path).path
        raise RuntimeError(f"{route} 검사 실패: {connection_error(exc)}") from None


def check_online(base: str) -> None:
    """Check actual assets and both SSE directions, removing the test room."""
    base = base.rstrip("/")
    page = (ROOT / "game.html").read_text(encoding="utf-8")
    assets = ["game.html", *re.findall(r'(?:src|href)="([^"?#]+\.(?:js|css))"', page)]
    for name in dict.fromkeys(assets):
        print(f"파일 검사: {name}", flush=True)
        with request(base, "/" + name) as response:
            raw = response.read()
            if response.headers.get("Content-Encoding") == "gzip":
                raw = gzip.decompress(raw)
            if hashlib.sha256(raw).digest() != hashlib.sha256((ROOT / name).read_bytes()).digest():
                raise RuntimeError(f"최신 파일과 다른 버전입니다: {name}")

    def post(path, data):
        with request(base, path, data) as response:
            return json.load(response)

    def event(stream, expected):
        name = None
        while True:
            line = stream.readline()
            if not line:
                raise RuntimeError("실시간 연결이 끊어졌습니다.")
            line = line.decode("utf-8").strip()
            if line.startswith("event: "):
                name = line[7:]
            elif line.startswith("data: ") and name == expected:
                return json.loads(line[6:])

    streams = []
    host = post("/api/rooms", {})
    path = f"/api/rooms/{host['room']}"
    try:
        host_stream = request(base, f"{path}/events?token={host['token']}")
        streams.append(host_stream)
        host_hello = event(host_stream, "hello")
        guest = post(path + "/join", {})
        guest_stream = request(base, f"{path}/events?token={guest['token']}")
        streams.append(guest_stream)
        guest_hello = event(guest_stream, "hello")
        if guest_hello["connected"] != [True, True]:
            raise RuntimeError("두 플레이어가 연결되지 않았습니다.")
        match = guest_hello["match"]
        host_body = {"token": host["token"], "stream": host_hello["stream"], "match": match}
        guest_body = {"token": guest["token"], "stream": guest_hello["stream"], "match": match}
        post(path + "/heartbeat", host_body)
        post(path + "/heartbeat", guest_body)
        started = time.monotonic()
        post(path + "/input", {**guest_body, "action": "left", "sequence": 1})
        incoming = event(host_stream, "input")
        if incoming.get("action") != "left" or incoming.get("sequence") != 1:
            raise RuntimeError("상대 조작을 중계하지 못했습니다.")
        snapshot = {"players": [{}, {}], "status": "playing", "paused": False}
        post(path + "/state", {**host_body, "snapshot": snapshot})
        if event(guest_stream, "state").get("snapshot") != snapshot:
            raise RuntimeError("경기 상태를 중계하지 못했습니다.")
        elapsed = round((time.monotonic() - started) * 1000)
        print(f"최신 게임 파일 · 방 생성/참가 · 양방향 실시간 중계 확인 완료 ({elapsed}ms).", flush=True)
    finally:
        try:
            post(path + "/leave", {"token": host["token"]})
        except (OSError, RuntimeError):
            # A failed cleanup request must not hide the original connection error.
            pass
        finally:
            for stream in streams:
                stream.close()


def tunnel_url(line: str) -> str | None:
    """Read forwarding events, never URLs from the provider's welcome banner."""
    line = re.sub(r"\x1b\[[0-9;]*m", "", line).strip()

    def normalize(value):
        if not isinstance(value, str):
            return None
        value = value.strip()
        address = urlsplit(value if "://" in value else "https://" + value)
        host = address.hostname or ""
        if address.scheme not in {"http", "https"} or address.username or address.password:
            return None
        if address.path not in {"", "/"} or address.query or address.fragment:
            return None
        if not re.fullmatch(r"[a-z0-9-]+\.(?:app\.)?(?:lhr\.life|lhr\.rocks|localhost\.run)", host):
            return None
        if host.split(".")[0] in {"admin", "api", "www", "docs", "ssh", "login", "status", "dashboard"}:
            return None
        try:
            if address.port not in {None, 80, 443}:
                return None
        except ValueError:
            return None
        return "https://" + host

    try:
        message = json.loads(line)
    except ValueError:
        message = None
    if isinstance(message, dict):
        if message.get("status") in {"error", "failed", "failure"}:
            return None
        # Current localhost.run responses wrap the forwarding event in CloudEvents.
        if isinstance(message.get("data"), dict):
            message = message["data"]
            if message.get("status") in {"error", "failed", "failure"}:
                return None
        for key in ("address", "domain", "url"):
            address = normalize(message.get(key))
            if address:
                return address
        line = message.get("message", "")
        if not isinstance(line, str):
            return None
    # Older/text output names the forwarded host on this specific status line.
    if not any(marker in line.lower() for marker in ("tunneled", "tunnelled", "forwarding", "connect to")):
        return None
    for candidate in re.findall(r"(?:https?://)?[A-Za-z0-9.-]+", line):
        address = normalize(candidate)
        if address:
            return address
    return None


def publish(port: int) -> int:
    ssh = shutil.which("ssh")
    if not ssh:
        print("Windows OpenSSH 클라이언트가 필요합니다. Windows 선택적 기능에서 설치해 주세요.")
        return 1
    messages: queue.Queue[str | None] = queue.Queue()
    with tempfile.TemporaryDirectory(prefix="tetridge-online-") as runtime:
        command = [
            ssh, "-F", os.devnull, "-T",
            "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
            "-o", "IdentityFile=none", "-o", "IdentityAgent=none",
            "-o", "StrictHostKeyChecking=accept-new",
            "-o", f"UserKnownHostsFile={Path(runtime) / 'known_hosts'}",
            "-o", "ConnectTimeout=12", "-o", "ServerAliveInterval=30",
            "-o", "ServerAliveCountMax=3", "-o", "ExitOnForwardFailure=yes",
            "-R", f"80:127.0.0.1:{port}", "nokey@localhost.run", "--", "--output", "json",
        ]
        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   text=True, encoding="utf-8", errors="replace")

        def collect():
            try:
                for line in process.stdout:
                    messages.put(line.strip())
            finally:
                messages.put(None)

        reader = threading.Thread(target=collect, daemon=True)
        reader.start()
        link_file = None
        link_content = None
        try:
            deadline = time.monotonic() + 45
            public_url = None
            while not public_url:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise RuntimeError("공개 주소 발급 시간이 초과됐습니다.")
                try:
                    line = messages.get(timeout=min(remaining, 1))
                except queue.Empty:
                    continue
                if line is None:
                    raise RuntimeError("외부 서버에 연결할 수 없습니다. 네트워크에서 SSH 연결이 차단됐을 수 있습니다.")
                public_url = tunnel_url(line)
                if not public_url and line:
                    print(line, flush=True)
            print(f"발급된 게임 서버 주소: {public_url}", flush=True)
            print("최신 파일과 실시간 대전을 검사합니다…", flush=True)
            verified = False
            try:
                check_online(public_url)
                verified = True
            except (OSError, RuntimeError) as exc:
                detail = connection_error(exc) if isinstance(exc, OSError) else str(exc)
                print(f"대전 검사 미완료: {detail}", flush=True)
                print("검사 실패로 공개 연결을 종료하지 않습니다. 접속 후 다시 확인해 주세요.", flush=True)
            if process.poll() is not None:
                raise RuntimeError("검사 중 공개 연결이 종료됐습니다. 다시 실행해 주세요.")
            link = public_url + "/game.html?mode=online"
            print(f"\n온라인 대전 주소: {link}", flush=True)
            print("두 사람 모두 이 주소로 접속하세요. 와이파이가 달라도 되며 VPN은 필요 없습니다.", flush=True)
            print("이 컴퓨터와 실행 창을 켜 두세요. 종료: Ctrl+C. 재실행하면 주소가 바뀔 수 있습니다.\n", flush=True)
            link_file = ROOT / "온라인 대전 주소.txt"
            verification = "대전 통신 검사 완료" if verified else "대전 통신 검사 미완료"
            link_content = link + "\n이 컴퓨터와 서버가 실행 중인 동안 사용하는 임시 주소입니다.\n" + verification + "\n"
            link_file.write_text(link_content, encoding="utf-8")
            # Stay in the foreground so the launcher owns both server and tunnel.
            process.wait()
            raise RuntimeError("공개 연결이 종료됐습니다. 실행 파일을 다시 열어 새 주소를 공유해 주세요.")
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
            reader.join(timeout=2)
            process.stdout.close()
            if link_file is not None:
                try:
                    # Leave another launcher's newer address alone.
                    if link_file.read_text(encoding="utf-8") == link_content:
                        link_file.unlink()
                except OSError:
                    pass


def main() -> int:
    parser = argparse.ArgumentParser(description="TETRIDGE 공개 온라인 대전 실행")
    parser.add_argument("--check-local", action="store_true", help="외부 접속 없이 현재 게임의 중계 기능 검사")
    parser.add_argument("--check-url", metavar="HTTPS_URL", help="배포된 서버의 버전과 양방향 대전 검사")
    args = parser.parse_args()
    if args.check_url:
        check_online(args.check_url)
        return 0
    # A fresh server from this exact folder avoids old copies already using port 8000.
    with GameServer(("127.0.0.1", 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            print(f"현재 게임 폴더: {ROOT}", flush=True)
            print(f"Local game server: http://127.0.0.1:{server.server_port}", flush=True)
            if args.check_local:
                check_online(f"http://127.0.0.1:{server.server_port}")
                return 0
            print("외부 공개 서버에 연결합니다…", flush=True)
            print("입력할 내용은 없습니다. 공개 주소 발급을 자동으로 기다립니다 (최대 45초).", flush=True)
            return publish(server.server_port)
        finally:
            server.shutdown()


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("\n온라인 대전 서버를 종료했습니다.")
    except (OSError, RuntimeError, ValueError) as exc:
        # Do not print token-bearing SSE URLs or a traceback containing credentials.
        if isinstance(exc, OSError):
            print(f"\n연결 실패: {connection_error(exc)}", file=sys.stderr)
        else:
            print(f"\n연결 실패: {exc}", file=sys.stderr)
        sys.exit(1)
