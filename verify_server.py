"""Exercise online rooms over real loopback HTTP and SSE connections."""

import json
import gzip
import re
import threading
import time
import urllib.error
import urllib.request

from server import GameServer, Handler, LOCK, ROOMS, ROOM_TTL, STREAM_TTL, sweep_rooms


def run() -> None:
    server = GameServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_port}"
    streams = []

    def post(path, value, expected=200):
        request = urllib.request.Request(
            base + path,
            data=json.dumps(value).encode(),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=4) as response:
                assert response.status == expected, (path, response.status, expected)
                return json.load(response)
        except urllib.error.HTTPError as exc:
            with exc:
                assert exc.code == expected, (path, exc.code, expected, exc.read())
                return json.load(exc)

    def event(stream, expected):
        name = None
        while True:
            raw = stream.readline()
            assert raw, f"Stream ended before {expected}"
            line = raw.decode().strip()
            if line.startswith("event: "):
                name = line[7:]
            if line.startswith("data: ") and name == expected:
                return json.loads(line[6:])

    def connect(credentials):
        address = base + f"/api/rooms/{credentials['room']}/events?token={credentials['token']}"
        stream = urllib.request.urlopen(address, timeout=4)
        streams.append(stream)
        return stream, event(stream, "hello")

    try:
        host = post("/api/rooms", {}, 201)
        code = host["room"]
        assert host["player"] == 0 and re.fullmatch(r"[A-Z0-9]{6}", code)
        another = post("/api/rooms", {}, 201)
        assert another["room"] != code
        path = f"/api/rooms/{code}"
        post(f"{path}/resume", {"token": None}, 403)

        host_stream, host_hello = connect(host)
        assert host_hello["connected"] == [True, False]
        event(host_stream, "room")
        guest = post(f"{path}/join", {})
        assert guest["player"] == 1
        waiting = event(host_stream, "room")
        assert waiting["joined"] == [True, True] and waiting["connected"] == [True, False]
        post(f"{path}/join", {}, 409)
        post(f"{path}/resume", {"token": "invalid"}, 403)
        guest_stream, guest_hello = connect(guest)
        assert guest_hello["inputBatch"] >= 2
        joined = event(host_stream, "room")
        assert joined["connected"] == guest_hello["connected"] == [True, True]
        event(guest_stream, "room")
        match = joined["match"]
        host_body = {"token": host["token"], "stream": host_hello["stream"], "match": match}
        guest_body = {"token": guest["token"], "stream": guest_hello["stream"], "match": match}
        for sequence, action in enumerate(("left", "rotateRight", "drop"), start=1):
            post(f"{path}/input", {**guest_body, "sequence": sequence, "action": action})
        post(f"{path}/input", {**guest_body, "sequence": 2, "action": "drop"}, 409)
        for sequence, action in enumerate(("left", "rotateRight", "drop"), start=1):
            assert event(host_stream, "input") == {"match": match, "action": action, "sequence": sequence, "stream": guest_hello["stream"]}
        batch = [{"sequence": 4, "action": "right"}, {"sequence": 5, "action": "rotateLeft"}]
        post(f"{path}/input", {**guest_body, "inputs": batch[::-1]}, 409)
        post(f"{path}/input", {**guest_body, "inputs": batch})
        for command in batch:
            assert event(host_stream, "input") == {"match": match, "action": command["action"], "sequence": command["sequence"], "stream": guest_hello["stream"]}
        snapshot = {"players": [{}, {}], "status": "playing", "paused": False}
        post(f"{path}/state", {**host_body, "snapshot": snapshot})
        assert event(guest_stream, "state") == {"match": match, "snapshot": snapshot}
        post(f"{path}/state", {**guest_body, "snapshot": snapshot}, 403)
        post(f"{path}/input", {**host_body, "action": "drop"}, 403)

        # Age only the guest's connection to simulate a silent network loss.
        with LOCK:
            ROOMS[code].streams[1].seen -= STREAM_TTL
            sweep_rooms(time.monotonic())
        assert event(host_stream, "room")["connected"] == [True, False]
        event(guest_stream, "reconnect")
        post(f"{path}/state", {**host_body, "snapshot": snapshot}, 409)
        assert post(f"{path}/resume", {"token": guest["token"]}) == guest
        return_stream, return_hello = connect(guest)
        assert return_hello["snapshot"] == snapshot and return_hello["match"] == match
        assert event(host_stream, "room")["connected"] == [True, True]
        event(return_stream, "room")
        post(f"{path}/heartbeat", guest_body, 409)
        guest_body["stream"] = return_hello["stream"]
        post(f"{path}/heartbeat", guest_body)

        # A host refresh restarts the match and keeps the guest's seat.
        assert post(f"{path}/resume", {"token": host["token"], "restart": True}) == host
        assert "새로고침" in event(host_stream, "closed")["reason"]
        reset = event(return_stream, "room")
        assert reset["joined"] == [True, True] and reset["match"] != match
        new_host_stream, new_host_hello = connect(host)
        assert new_host_hello["match"] == reset["match"]
        event(new_host_stream, "room")
        event(return_stream, "room")
        post(f"{path}/input", {**guest_body, "action": "drop"}, 409)
        with LOCK:
            assert ROOMS[code].snapshot is None

        post(f"{path}/leave", {"token": guest["token"]})
        event(return_stream, "closed")
        assert event(new_host_stream, "room")["joined"] == [True, False]
        post(f"{path}/resume", {"token": guest["token"]}, 403)
        replacement = post(f"{path}/join", {})
        assert replacement["token"] != guest["token"]
        assert event(new_host_stream, "room")["joined"] == [True, True]
        replacement_stream, replacement_hello = connect(replacement)
        assert replacement_hello["snapshot"] is None and replacement_hello["connected"] == [True, True]

        post(f"{path}/leave", {"token": host["token"]})
        assert "방장이 나가서" in event(replacement_stream, "closed")["reason"]
        post(f"{path}/resume", {"token": replacement["token"]}, 404)
        with LOCK:
            ROOMS[another["room"]].updated -= ROOM_TTL
            sweep_rooms(time.monotonic())
        post(f"/api/rooms/{another['room']}/resume", {"token": another["token"]}, 404)

        for asset in ("/", "/game.html?mode=online", "/game.js", "/items.html", "/visual-theme.css",
                      "/visual-art.js", "/player-profiles.js", "/game-finale.js",
                      "/bridge-collapse.js", "/assets/kenney/hud_heart.svg"):
            with urllib.request.urlopen(base + asset, timeout=4) as response:
                assert response.status == 200 and response.read(1)
        with urllib.request.urlopen(base + "/planck.min.js", timeout=4) as response:
            original = response.read()
        request = urllib.request.Request(base + "/planck.min.js", headers={"Accept-Encoding": "gzip"})
        with urllib.request.urlopen(request, timeout=4) as response:
            compressed = response.read()
            tag = response.headers["ETag"]
            assert response.headers["Content-Encoding"] == "gzip"
            assert gzip.decompress(compressed) == original
            assert len(compressed) < len(original) / 2
        request = urllib.request.Request(base + "/planck.min.js",
                                         headers={"Accept-Encoding": "gzip", "If-None-Match": tag})
        try:
            urllib.request.urlopen(request, timeout=4)
            raise AssertionError("Unchanged asset should be revalidated")
        except urllib.error.HTTPError as exc:
            assert exc.code == 304
        request = urllib.request.Request(base + "/planck.min.js", headers={"Accept-Encoding": "gzip;q=0"})
        with urllib.request.urlopen(request, timeout=4) as response:
            assert response.headers.get("Content-Encoding") is None and response.read() == original

        for private in ("/server.py", "/assets/kenney/License.txt"):
            try:
                urllib.request.urlopen(base + private, timeout=4)
                raise AssertionError(f"Private path served: {private}")
            except urllib.error.HTTPError as exc:
                assert exc.code == 404

        print("Online room, two-way SSE, disconnect/reconnect, refresh, leave, expiry and assets checks passed.")
    finally:
        for stream in streams:
            stream.close()
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    run()
