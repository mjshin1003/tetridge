"""Serve TETRIDGE and relay temporary two-player rooms using the stdlib."""

from __future__ import annotations

import json
import gzip
import hashlib
import mimetypes
import os
import secrets
import socket
import string
import threading
import time
import zlib
from collections import deque
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from realtime import WebSocket, handshake


ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets" / "kenney"
FILES = {
    "index.html", "style.css", "script.js", "planck.min.js",
    "game.html", "game.css", "game.js", "game-network.js", "game-music.js", "game-finale.js", "lab-physics.js", "bridge-rule.js", "bridge-collapse.js",
    "visual-art.js", "visual-theme.css", "items.html", "item-data.js",
    "item-catalog.js", "how-to-play.html", "guide-scenes.js", "physics-demo.html", "player-profiles.js",
}
LOCK = threading.RLock()
ALPHABET = string.ascii_uppercase + string.digits
ROOM_TTL = 2 * 60 * 60
STREAM_TTL = 12
MAX_PENDING_INPUTS = 128
MAX_INPUT_BATCH = 8
INPUT_ACTIONS = {"left", "right", "rotateLeft", "rotateRight", "drop", "item", "blast"}
AVATARS = (
    "green", "pink", "purple", "red", "blue", "orange", "yellow", "black", "white",
    "brown", "cyan", "lime", "maroon", "rose", "banana", "gray", "tan", "coral",
)


def read_profile(value: object) -> dict[str, str] | None:
    if not isinstance(value, dict):
        return None
    name, avatar = value.get("name"), value.get("avatar")
    if not isinstance(name, str) or len(name) > 20 or any(ord(char) < 32 or 0xD800 <= ord(char) <= 0xDFFF for char in name):
        return None
    if avatar not in AVATARS:
        return None
    return {"name": name.strip(), "avatar": avatar}


@dataclass
class Stream:
    id: str = field(default_factory=lambda: secrets.token_urlsafe(12))
    seen: float = field(default_factory=time.monotonic)
    condition: threading.Condition = field(default_factory=lambda: threading.Condition(LOCK))
    events: deque = field(default_factory=deque)
    state: dict | None = None
    terminal: tuple | None = None
    last_input: int = 0
    flow_control: bool = False
    awaiting_state: int = 0
    state_serial: int = 0

    def send(self, event: str, data: dict) -> None:
        if event == "state":
            # Only the most recent frame is useful to a slower guest.
            self.state = data
        else:
            self.events.append((event, data))
        self.condition.notify()

    def close(self, reason: str | None = None) -> None:
        self.terminal = ("closed", {"reason": reason}) if reason else ("reconnect", {})
        self.condition.notify()

    def next_packet(self) -> tuple[str, dict] | None:
        with self.condition:
            self.condition.wait_for(
                lambda: self.terminal or self.events or (self.state is not None and not self.awaiting_state), timeout=2
            )
            if self.terminal:
                return self.terminal
            if self.events:
                return self.events.popleft()
            if self.state is not None and not self.awaiting_state:
                frame, self.state = self.state, None
                if self.flow_control:
                    self.state_serial += 1
                    self.awaiting_state = self.state_serial
                    frame = {**frame, "serial": self.state_serial}
                return "state", frame
            return None


@dataclass
class Room:
    tokens: list[str | None] = field(default_factory=lambda: [secrets.token_urlsafe(24), None])
    streams: list[Stream | None] = field(default_factory=lambda: [None, None])
    match: int = 0
    snapshot: dict | None = None
    profiles: list[dict[str, str] | None] = field(default_factory=lambda: [None, None])
    updated: float = field(default_factory=time.monotonic)

    def roster(self) -> dict:
        return {
            "joined": [token is not None for token in self.tokens],
            "connected": [stream is not None for stream in self.streams],
            "match": self.match,
            "profiles": self.profiles.copy(),
        }

    def credentials(self, code: str, player: int) -> dict:
        return {"room": code, "token": self.tokens[player], "player": player}

    def announce(self) -> None:
        roster = self.roster()
        for stream in self.streams:
            if stream is not None:
                stream.send("room", roster)

    def disconnect(self, player: int, reason: str | None = None) -> None:
        stream = self.streams[player]
        if stream is not None:
            self.streams[player] = None
            stream.close(reason)

    def new_match(self) -> None:
        self.match += 1
        self.snapshot = None
        for stream in self.streams:
            if stream is not None:
                stream.state = None
                stream.awaiting_state = 0
                stream.events.clear()


ROOMS: dict[str, Room] = {}


def room_code() -> str:
    while True:
        code = "".join(secrets.choice(ALPHABET) for _ in range(6))
        if code not in ROOMS:
            return code


def close_room(code: str, reason: str) -> None:
    room = ROOMS.pop(code)
    for player in range(2):
        room.disconnect(player, reason)


def sweep_rooms(now: float) -> None:
    for code, room in list(ROOMS.items()):
        if now - room.updated >= ROOM_TTL:
            close_room(code, "두 시간 동안 활동이 없어 방이 닫혔습니다.")
            continue
        changed = False
        for player, stream in enumerate(room.streams):
            if stream is not None and now - stream.seen >= STREAM_TTL:
                room.disconnect(player)
                changed = True
        if changed:
            room.announce()


def error(status: int, message: str) -> tuple[int, dict]:
    return status, {"error": message}


ASSET_CACHE = {}
ASSET_LOCK = threading.Lock()


def static_asset(file):
    stamp = file.stat()
    signature = (stamp.st_mtime_ns, stamp.st_size)
    with ASSET_LOCK:
        cached = ASSET_CACHE.get(file)
        if cached and cached[0] == signature:
            return cached[1:]
    raw = file.read_bytes()
    compressed = gzip.compress(raw, compresslevel=5, mtime=0)
    tag = hashlib.sha256(raw).hexdigest()[:20]
    with ASSET_LOCK:
        ASSET_CACHE[file] = (signature, raw, compressed, tag)
    return raw, compressed, tag


def accepts_gzip(header):
    for item in header.lower().split(","):
        name, *parameters = item.strip().split(";")
        if name.strip() != "gzip":
            continue
        try:
            quality = next((float(value.strip()[2:]) for value in parameters if value.strip().startswith("q=")), 1)
        except ValueError:
            return False
        return 0 < quality <= 1
    return False


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True

    def log_message(self, format: str, *args) -> None:
        # EventSource URLs contain temporary room tokens.
        pass

    def json_reply(self, status: int, data: dict) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def body(self, limit: int = 400_000) -> dict | None:
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= limit:
                self.close_connection = True
                return None
            data = json.loads(self.rfile.read(size))
            return data if isinstance(data, dict) else None
        except ValueError:
            return None

    def parts(self) -> list[str]:
        return [part for part in urlsplit(self.path).path.split("/") if part]

    @staticmethod
    def player_for(room: Room, token: object) -> int | None:
        if isinstance(token, str) and token in room.tokens:
            return room.tokens.index(token)
        return None

    def do_GET(self) -> None:
        parts = self.parts()
        if len(parts) == 4 and parts[:2] == ["api", "rooms"] and parts[3] == "events":
            return self.events(parts[2])
        if len(parts) == 4 and parts[:2] == ["api", "rooms"] and parts[3] == "socket":
            return self.websocket(parts[2])
        filename = parts[0] if parts else "index.html"
        if len(parts) <= 1 and filename in FILES:
            file = ROOT / filename
        elif parts == ["assets", "music", "tetridge-chiptune.wav"]:
            file = ROOT / "assets" / "music" / "tetridge-chiptune.wav"
        elif len(parts) == 3 and parts[:2] == ["assets", "kenney"]:
            file = (ASSETS / parts[2]).resolve()
            if file.parent != ASSETS or file.suffix != ".svg" or not file.is_file():
                return self.json_reply(*error(404, "파일을 찾을 수 없습니다."))
        else:
            return self.json_reply(*error(404, "파일을 찾을 수 없습니다."))
        compressible = file.suffix in {".html", ".js", ".css", ".svg"}
        compressed = compressible and accepts_gzip(self.headers.get("Accept-Encoding", ""))
        if compressible:
            raw, zipped, tag = static_asset(file)
            if compressed:
                raw = zipped
            etag = '"' + tag + ("-gzip" if compressed else "") + '"'
        else:
            raw, etag = file.read_bytes(), None
        unchanged = etag is not None and self.headers.get("If-None-Match") == etag
        self.send_response(304 if unchanged else 200)
        if compressible:
            self.send_header("Vary", "Accept-Encoding")
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "no-cache")
        if not unchanged:
            mime = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
            self.send_header("Content-Type", mime + ("; charset=utf-8" if mime.startswith("text/") or "javascript" in mime else ""))
            if compressed:
                self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        if not unchanged:
            self.wfile.write(raw)

    def subscribe(self, code: str):
        token = parse_qs(urlsplit(self.path).query).get("token", [None])[0]
        with LOCK:
            room = ROOMS.get(code)
            player = self.player_for(room, token) if room else None
            if player is not None:
                room.disconnect(player, "다른 창에서 같은 참가 정보로 연결했습니다.")
                stream = Stream()
                room.streams[player] = stream
                hello = {**room.roster(), "stream": stream.id, "inputBatch": MAX_INPUT_BATCH}
                if player == 1:
                    hello["snapshot"] = room.snapshot
                room.announce()
        if room is None:
            return self.json_reply(*error(404, "방을 찾을 수 없습니다."))
        if player is None:
            return self.json_reply(*error(403, "참가 정보가 올바르지 않습니다."))

        return room, player, stream, hello

    def events(self, code: str) -> None:
        subscribed = self.subscribe(code)
        if subscribed is None:
            return
        room, player, stream, hello = subscribed

        self.close_connection = True
        self.connection.settimeout(8)
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-store, no-transform")
            self.send_header("Connection", "close")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            self.write_event("hello", hello)
            while True:
                packet = stream.next_packet()
                if packet is None:
                    self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
                    continue
                name, data = packet
                self.write_event(name, data)
                if name in {"closed", "reconnect"}:
                    break
        except OSError:
            pass
        finally:
            with LOCK:
                if room.streams[player] is stream:
                    room.streams[player] = None
                    room.announce()

    def websocket(self, code: str) -> None:
        try:
            accept, compressed = handshake(self.headers)
        except (ValueError, UnicodeError):
            return self.json_reply(*error(400, "Invalid WebSocket handshake"))
        subscribed = self.subscribe(code)
        if subscribed is None:
            return
        room, player, stream, hello = subscribed
        stream.flow_control = True
        self.close_connection = True
        self.connection.settimeout(20)
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        if compressed:
            self.send_header("Sec-WebSocket-Extensions",
                             "permessage-deflate; server_no_context_takeover; client_no_context_takeover")
        self.end_headers()
        self.wfile.flush()
        wire = WebSocket(self.rfile, self.connection, compressed)
        stopped = threading.Event()

        def read_messages():
            try:
                while not stopped.is_set():
                    packet = wire.receive()
                    with LOCK:
                        if room.streams[player] is not stream:
                            break
                        stream.seen = time.monotonic()
                        if packet is None:
                            continue
                        operation, data = packet.get("op"), packet.get("data", {})
                        if not isinstance(data, dict):
                            raise ValueError("Invalid WebSocket payload")
                        if operation == "viewed":
                            if data.get("serial") == stream.awaiting_state:
                                stream.awaiting_state = 0
                                stream.condition.notify()
                            continue
                        if operation not in {"heartbeat", "input", "state", "signal"}:
                            raise ValueError("Invalid WebSocket operation")
                        authenticated = {**data, "token": room.tokens[player], "stream": stream.id}
                        status, result = self.room_request(["api", "rooms", code, operation], authenticated)
                        if status >= 400:
                            stream.send("failure", {"status": status, **result})
                        elif operation == "state":
                            stream.send("sent", {"sequence": data.get("sequence")})
            except (OSError, EOFError, ValueError, RecursionError, zlib.error):
                pass
            finally:
                stopped.set()
                with LOCK:
                    stream.close()

        reader = threading.Thread(target=read_messages, daemon=True)
        try:
            wire.send_json("hello", hello)
            reader.start()
            while not stopped.is_set():
                packet = stream.next_packet()
                if packet is None:
                    wire.send(9)
                    continue
                name, data = packet
                wire.send_json(name, data)
                if name in {"closed", "reconnect"}:
                    break
        except OSError:
            pass
        finally:
            stopped.set()
            with LOCK:
                if room.streams[player] is stream:
                    room.streams[player] = None
                    room.announce()
            try:
                self.connection.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            if reader.ident is not None:
                reader.join(timeout=1)

    def write_event(self, name: str, data: dict) -> None:
        payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        self.wfile.write(f"event: {name}\ndata: {payload}\n\n".encode("utf-8"))
        self.wfile.flush()

    def do_POST(self) -> None:
        data = self.body()
        if data is None:
            return self.json_reply(*error(400, "요청 형식이 올바르지 않습니다."))
        with LOCK:
            result = self.room_request(self.parts(), data)
        self.json_reply(*result)

    def room_request(self, parts: list[str], data: dict) -> tuple[int, dict]:
        now = time.monotonic()
        profile = None
        if "profile" in data:
            profile = read_profile(data["profile"])
            if profile is None:
                return error(400, "닉네임과 캐릭터를 확인해 주세요.")
        if parts == ["api", "rooms"]:
            sweep_rooms(now)
            if len(ROOMS) >= 100:
                return error(503, "방을 더 만들 수 없습니다.")
            code = room_code()
            room = ROOMS[code] = Room()
            room.profiles[0] = profile
            return 201, room.credentials(code, 0)

        if len(parts) != 4 or parts[:2] != ["api", "rooms"]:
            return error(404, "요청을 찾을 수 없습니다.")
        code, operation = parts[2:]
        room = ROOMS.get(code)
        if room is None:
            return error(404, "방을 찾을 수 없습니다.")
        if operation == "join":
            if room.tokens[1] is not None:
                return error(409, "이미 두 명이 참가한 방입니다.")
            room.tokens[1] = secrets.token_urlsafe(24)
            room.profiles[1] = profile
            room.updated = now
            room.new_match()
            room.announce()
            return 200, room.credentials(code, 1)

        player = self.player_for(room, data.get("token"))
        if player is None:
            return error(403, "참가 정보가 올바르지 않습니다.")
        if operation == "resume":
            if data.get("restart") is True and player == 0:
                room.disconnect(0, "방장이 새로고침하여 새 경기를 시작합니다.")
                room.new_match()
                room.updated = now
                room.announce()
            return 200, room.credentials(code, player)
        if operation == "profile":
            if profile is None:
                return error(400, "닉네임과 캐릭터를 확인해 주세요.")
            room.profiles[player] = profile
            room.updated = now
            room.announce()
            return 200, {"ok": True}
        if operation == "leave":
            if player == 0:
                close_room(code, "방장이 나가서 방이 닫혔습니다.")
            else:
                room.disconnect(1, "방에서 나왔습니다.")
                room.tokens[1] = None
                room.profiles[1] = None
                room.updated = now
                room.new_match()
                room.announce()
            return 200, {"ok": True}

        if operation not in {"heartbeat", "state", "input", "signal"}:
            return error(404, "요청을 찾을 수 없습니다.")
        if (operation == "state" and player != 0) or (operation == "input" and player != 1):
            return error(403, "이 작업을 할 수 없습니다.")
        stream = room.streams[player]
        if stream is None or data.get("stream") != stream.id:
            return error(409, "연결을 다시 확인하는 중입니다.")
        stream.seen = now
        if operation == "heartbeat":
            return 200, {"ok": True}
        if data.get("match") != room.match or None in room.streams:
            return error(409, "상대와 연결되면 진행할 수 있습니다.")

        if operation == "signal":
            signal = data.get("signal")
            if not isinstance(signal, dict) or not isinstance(signal.get("id"), str) or not 0 < len(signal["id"]) <= 128:
                return error(400, "Invalid peer signal")
            if "description" in signal:
                description = signal["description"]
                expected = "offer" if player == 0 else "answer"
                if (not isinstance(description, dict) or description.get("type") != expected
                        or not isinstance(description.get("sdp"), str) or len(description["sdp"]) > 64000):
                    return error(400, "Invalid peer description")
                signal = {"id": signal["id"], "description": {"type": expected, "sdp": description["sdp"]}}
            else:
                candidate = signal.get("candidate")
                if (not isinstance(candidate, dict) or not isinstance(candidate.get("candidate"), str)
                        or len(candidate["candidate"]) > 4096
                        or candidate.get("sdpMid") is not None and not isinstance(candidate["sdpMid"], str)
                        or isinstance(candidate.get("sdpMid"), str) and len(candidate["sdpMid"]) > 64
                        or candidate.get("sdpMLineIndex") is not None and
                        (type(candidate["sdpMLineIndex"]) is not int or not 0 <= candidate["sdpMLineIndex"] <= 100)):
                    return error(400, "Invalid peer candidate")
                signal = {"id": signal["id"], "candidate": {key: candidate[key] for key in
                          ("candidate", "sdpMid", "sdpMLineIndex", "usernameFragment") if key in candidate}}
                fragment = signal["candidate"].get("usernameFragment")
                if fragment is not None and (not isinstance(fragment, str) or len(fragment) > 256):
                    return error(400, "Invalid peer candidate")
            target = room.streams[1 - player]
            if len(target.events) >= MAX_PENDING_INPUTS:
                return error(429, "Peer signal queue is full")
            room.updated = now
            target.send("signal", {"match": room.match, "stream": stream.id, "signal": signal})
            return 200, {"ok": True}

        if operation == "state":
            snapshot = data.get("snapshot")
            if not isinstance(snapshot, dict) or not isinstance(snapshot.get("players"), list) or len(snapshot["players"]) != 2:
                return error(400, "게임 상태가 올바르지 않습니다.")
            if room.snapshot != snapshot:
                room.updated = now
                room.snapshot = snapshot
            room.streams[1].send("state", {"match": room.match, "snapshot": snapshot})
        else:
            inputs = data.get("inputs", [data])
            if not isinstance(inputs, list) or not 0 < len(inputs) <= MAX_INPUT_BATCH:
                return error(400, "조작 묶음이 올바르지 않습니다.")
            last_sequence = stream.last_input
            actions = []
            for command in inputs:
                if not isinstance(command, dict):
                    return error(400, "조작을 알 수 없습니다.")
                action, sequence = command.get("action"), command.get("sequence")
                if not isinstance(action, str) or action not in INPUT_ACTIONS:
                    return error(400, "조작을 알 수 없습니다.")
                if type(sequence) is not int or sequence <= last_sequence:
                    return error(409, "이미 처리했거나 이전에 보낸 조작입니다.")
                actions.append((action, sequence))
                last_sequence = sequence
            host = room.streams[0]
            if len(host.events) + len(actions) > MAX_PENDING_INPUTS:
                return error(429, "조작이 밀려 있습니다. 잠시 후 다시 시도하세요.")
            room.updated = now
            stream.last_input = last_sequence
            for action, sequence in actions:
                host.send("input", {"match": room.match, "action": action, "sequence": sequence, "stream": stream.id})
        return 200, {"ok": True}


class GameServer(ThreadingHTTPServer):
    def service_actions(self) -> None:
        with LOCK:
            sweep_rooms(time.monotonic())


def main() -> None:
    host = os.getenv("HOST", "0.0.0.0")
    port = int(os.getenv("PORT", "8000"))
    with GameServer((host, port), Handler) as server:
        if host == "0.0.0.0":
            print(f"TETRIDGE (this computer): http://127.0.0.1:{port}/", flush=True)
            try:
                addresses = sorted({
                    info[4][0]
                    for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
                    if not info[4][0].startswith(("127.", "169.254."))
                    and info[4][0] != "0.0.0.0"
                })
            except OSError:
                addresses = []
            for address in addresses:
                print(f"TETRIDGE (same Wi-Fi/LAN): http://{address}:{port}/game.html?mode=online", flush=True)
            print("Keep this server running. Players on the same Wi-Fi/LAN do not need a VPN.", flush=True)
        else:
            print(f"TETRIDGE: http://{host}:{port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
