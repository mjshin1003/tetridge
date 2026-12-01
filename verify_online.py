"""Regression checks for tunnel discovery and actionable, redacted failures."""

import io
import json
import ssl
import unittest
import urllib.error
from unittest.mock import MagicMock, patch
from contextlib import nullcontext

from online import connection_error, publish, request, tunnel_url


class TunnelDiscoveryTests(unittest.TestCase):
    def test_welcome_banner_is_not_a_forwarded_game_address(self):
        banner = [
            "Welcome to localhost.run!",
            "To set up and manage custom domains go to https://admin.localhost.run/",
            "More details at https://localhost.run/docs/custom-domains",
            "Visit https://localhost.run/docs/",
        ]
        self.assertTrue(all(tunnel_url(line) is None for line in banner))
        forwarding = "47970a65005227.lhr.life tunneled with tls termination, https://47970a65005227.lhr.life"
        received = next(filter(None, (tunnel_url(line) for line in [*banner, forwarding])))
        self.assertEqual(received, "https://47970a65005227.lhr.life")

    def test_structured_forwarding_events_and_older_text(self):
        for record in (
            {"address": "abc123.lhr.life", "tls": True},
            {"address": "https://abc123.lhr.life"},
            {"domain": "abc123.lhr.life", "status": "success"},
        ):
            self.assertEqual(tunnel_url(json.dumps(record)), "https://abc123.lhr.life")
        self.assertEqual(
            tunnel_url("abc123.localhost.run tunnelled with tls termination, https://abc123.localhost.run"),
            "https://abc123.localhost.run",
        )

    def test_current_cloudevent_and_app_domain(self):
        record = {
            "specversion": "1.0",
            "type": "run.localhost.tunnel.registered",
            "data": {"address": "abc123.app.lhr.life"},
        }
        self.assertEqual(tunnel_url(json.dumps(record)), "https://abc123.app.lhr.life")
        self.assertEqual(
            tunnel_url("abc123.app.lhr.life tunneled with tls termination"),
            "https://abc123.app.lhr.life",
        )
        record["data"]["status"] = "error"
        self.assertIsNone(tunnel_url(json.dumps(record)))
        record["data"] = {"address": "abc123.app.lhr.life.evil.example"}
        self.assertIsNone(tunnel_url(json.dumps(record)))
        record["status"] = "failed"
        record["data"] = {"address": "abc123.app.lhr.life"}
        self.assertIsNone(tunnel_url(json.dumps(record)))

    def test_other_addresses_and_failed_events_are_rejected(self):
        for record in (
            {"address": "https://admin.localhost.run"},
            {"address": "https://abc123.lhr.life.evil.example"},
            {"address": "https://abc123.lhr.life@evil.example"},
            {"address": "abc123.lhr.life", "status": "error"},
        ):
            self.assertIsNone(tunnel_url(json.dumps(record)))

    def test_temporary_check_failure_keeps_the_tunnel_running(self):
        process = MagicMock()
        process.stdout = io.StringIO(json.dumps({"address": "abc123.app.lhr.life"}) + "\n")
        process.poll.side_effect = [None, 0]
        root = MagicMock()
        with patch("online.shutil.which", return_value="ssh"), \
             patch("online.tempfile.TemporaryDirectory", return_value=nullcontext("runtime")), \
             patch("online.subprocess.Popen", return_value=process), \
             patch("online.check_online", side_effect=RuntimeError("HTTP timeout")), \
             patch("online.ROOT", root), patch("sys.stdout", io.StringIO()):
            with self.assertRaises(RuntimeError):
                publish(12345)
        process.wait.assert_called_once_with()
        process.terminate.assert_not_called()
        link_file = root.__truediv__.return_value
        link_file.write_text.assert_called_once()
        saved = link_file.write_text.call_args.args[0]
        self.assertIn("https://abc123.app.lhr.life/game.html?mode=online", saved)
        self.assertIn("검사 미완료", saved)

    def test_http_failure_reports_route_and_status_without_token(self):
        token = "private-room-token"
        error = urllib.error.HTTPError(
            "https://example.com/api/rooms/ABC123/events?token=" + token,
            502, "Bad Gateway", {}, io.BytesIO(b""),
        )
        with patch("online.urllib.request.urlopen", side_effect=error):
            with self.assertRaises(RuntimeError) as result:
                request("https://example.com", "/api/rooms/ABC123/events?token=" + token)
        message = str(result.exception)
        self.assertIn("HTTP 502", message)
        self.assertIn("/events", message)
        self.assertNotIn(token, message)

    def test_certificates_and_timeouts_are_distinguishable(self):
        certificate_error = ssl.SSLCertVerificationError(1, "certificate verify failed")
        self.assertIn("HTTPS", connection_error(urllib.error.URLError(certificate_error)))
        self.assertIn("8", connection_error(TimeoutError()))


if __name__ == "__main__":
    unittest.main()
