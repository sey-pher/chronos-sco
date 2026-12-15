"""Offline tests. Credentials, configuration, accounting and transport are test doubles."""

import concurrent.futures
import contextlib
from email.message import Message
import json
import multiprocessing
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

SOURCE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / "sam"))
import desk_provider as provider
import desk_bridge as bridge


PROJECTION = {"context": "none", "cues": ["air_moisture"]}
OPTIONS = ["humidity_reading"]
CATALOG = json.loads((SOURCE / "web/desk-language.json").read_text(encoding="utf-8"))
SETTINGS = {
    "enabled": True, "model": "gpt-4.1-mini",
    "calls_per_minute": 4, "calls_per_day": 6, "calls_total": 10,
    "max_input_tokens": 2048, "max_output_tokens": 64, "tokens_total": 50000,
    "budget_micro_usd": 1000000, "input_micro_usd_per_million": 1000000,
    "output_micro_usd_per_million": 4000000,
}


def reply(choice="humidity_reading"):
    return {"status": "completed", "output": [
        {"type": "message", "role": "assistant", "status": "completed",
         "content": [{"type": "output_text", "text": json.dumps({"choice": choice})}]}]}


def encoded(value):
    return json.dumps(value).encode("utf-8")


@contextlib.contextmanager
def temporary_install(base):
    base = Path(base)
    with patch.object(provider, "KEY", base / "fake-key"), patch.object(provider, "CONFIG", base / "config"), \
            patch.object(provider, "LEDGER", base / "private" / "ledger.sqlite3"), \
            patch.object(bridge, "load_catalog", return_value=CATALOG), \
            patch.object(provider, "send", return_value=encoded(reply())) as transport:
        yield transport


def independent_worker(base):
    # Spawned processes share only the persistent SQLite file.
    with temporary_install(base) as transport:
        answer = provider.choose(PROJECTION, OPTIONS)
        return answer, transport.call_count


class ProviderTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.base = Path(self.dir.name)
        self.scope = temporary_install(self.base)
        self.transport = self.scope.__enter__()
        self.addCleanup(self.scope.__exit__, None, None, None)
        provider.KEY.write_text("test-only-placeholder", encoding="ascii")
        self.configure()

    def configure(self, **values):
        provider.CONFIG.write_text(json.dumps({**SETTINGS, **values}), encoding="ascii")

    def ask(self):
        return provider.choose(PROJECTION, OPTIONS)

    def reservations(self):
        with contextlib.closing(sqlite3.connect(provider.LEDGER)) as db:
            return db.execute("SELECT at, tokens, cost FROM reservations").fetchall()

    def test_request_contains_only_labels_and_instructions(self):
        self.assertEqual(self.ask(), "humidity_reading")
        key, payload = self.transport.call_args.args
        self.assertEqual(key, "test-only-placeholder")
        body = json.loads(payload)
        self.assertEqual(json.loads(body["input"]), PROJECTION)
        self.assertFalse(body["store"])
        self.assertEqual(body["tools"], [])
        self.assertEqual(body["tool_choice"], "none")
        self.assertEqual(body["model"], SETTINGS["model"])
        self.assertEqual(body["max_output_tokens"], SETTINGS["max_output_tokens"])
        self.assertNotIn(key.encode(), payload)
        fmt = body["text"]["format"]
        self.assertEqual(fmt["type"], "json_schema")
        self.assertTrue(fmt["strict"])
        schema = fmt["schema"]
        self.assertFalse(schema["additionalProperties"])
        self.assertEqual(schema["required"], ["choice"])
        self.assertEqual(schema["properties"]["choice"]["enum"], OPTIONS + [provider.ABSTAIN])
        self.assertEqual(self.reservations()[0][1:], (2112, 2304))

    def test_no_config_no_key_no_network_or_ledger(self):
        provider.CONFIG.unlink()
        self.assertIsNone(self.ask())
        self.configure(enabled=False)
        self.assertIsNone(self.ask())
        for invalid in [{"model":"https://other.invalid"}, {"calls_total":True}, {"max_output_tokens":6000},
                        {"input_micro_usd_per_million":0}, {"api_url":"https://other.invalid"}]:
            self.configure(**invalid)
            self.assertIsNone(self.ask())
        self.configure()
        provider.KEY.unlink()
        self.assertIsNone(self.ask())
        provider.KEY.write_text("invalid\nheader-injection", encoding="ascii")
        self.assertIsNone(self.ask())
        self.assertFalse(provider.LEDGER.exists())
        self.transport.assert_not_called()

    def test_invalid_projections_never_leave_the_server(self):
        for projected, choices in [
                ({**PROJECTION, "question": "private text"}, OPTIONS),
                ({"cues": ["private text"], "context": "none"}, OPTIONS),
                ({"cues": ["air_moisture"], "context":"unlisted-context"}, OPTIONS),
                ({"cues": ["air_moisture"] * 9, "context":"none"}, OPTIONS),
                (PROJECTION, ["unlisted_label"]), (PROJECTION, OPTIONS * 2), (PROJECTION, []),
                (PROJECTION, [provider.ABSTAIN]), (None, OPTIONS)]:
            self.assertIsNone(provider.choose(projected, choices))
        self.transport.assert_not_called()
        self.assertFalse(provider.LEDGER.exists())

    def test_only_one_completed_valid_message_is_accepted(self):
        self.configure(calls_per_minute=60, calls_per_day=60, calls_total=60)
        message = reply()["output"][0]
        for raw in [b"{}", b"not-json", b"x" * (provider.MAX_REPLY + 1), encoded(reply("private text")),
                    encoded(reply(provider.ABSTAIN)), encoded({**reply(), "status":"incomplete"}),
                    encoded({**reply(), "error":{"message":"provider error"}}),
                    encoded({**reply(), "output":[message, message]}),
                    encoded({**reply(), "output":[{**message, "role":"user"}]}),
                    encoded({**reply(), "output":[{**message, "content":[{"type":"refusal"}]}]}),
                    encoded({**reply(), "output":[{**message, "content":[{"type":"output_text",
                        "text":'{"choice":"humidity_reading","choice":"humidity_reading"}'}]}]})]:
            self.transport.return_value = raw
            self.assertIsNone(self.ask())
        self.assertEqual(self.transport.call_count, 11)

    def test_failures_consume_exactly_one_reservation(self):
        self.configure(calls_total=2)
        self.transport.side_effect = TimeoutError("simulated transport timeout")
        self.assertIsNone(self.ask())
        self.transport.side_effect = None
        self.transport.return_value = b"invalid JSON"
        self.assertIsNone(self.ask())
        self.transport.return_value = encoded(reply())
        self.assertIsNone(self.ask())
        self.assertEqual(self.transport.call_count, 2)
        self.assertEqual(len(self.reservations()), 2)

    def test_rolling_minute_utc_day_lifetime_and_clock_rollback(self):
        self.configure(calls_per_minute=1, calls_per_day=2, calls_total=3)
        for second, allowed in ((86400,True),(86459,False),(86460,True),(86399,False),
                                (86520,False),(172800,True),(259200,False)):
            with patch.object(provider.time, "time", return_value=second):
                self.assertEqual(self.ask() is not None, allowed, second)
        self.assertEqual(self.transport.call_count, 3)

    def test_reserved_cost_and_tokens_and_payload_upper_bound(self):
        self.configure(tokens_total=2111)
        self.assertIsNone(self.ask())
        self.configure(budget_micro_usd=2303)
        self.assertIsNone(self.ask())
        self.configure(max_input_tokens=512)
        self.assertIsNone(self.ask())
        self.transport.assert_not_called()
        self.configure(tokens_total=2112, budget_micro_usd=2304)
        self.assertEqual(self.ask(), "humidity_reading")
        self.assertIsNone(self.ask())

    def test_durable_multi_process_quota_with_restart(self):
        self.configure(calls_total=2)
        with concurrent.futures.ProcessPoolExecutor(max_workers=4, mp_context=multiprocessing.get_context("spawn")) as workers:
            outcomes = list(workers.map(independent_worker, [str(self.base)] * 8))
        self.assertEqual(sum(calls for _, calls in outcomes), 2)
        self.assertEqual(sum(answer == "humidity_reading" for answer, _ in outcomes), 2)
        self.assertIsNone(self.ask())
        self.transport.assert_not_called()
        self.assertEqual(len(self.reservations()), 2)

    def test_damaged_ledger_fails_closed(self):
        provider.LEDGER.parent.mkdir(mode=0o700)
        provider.LEDGER.write_bytes(b"not-a-database")
        self.assertIsNone(self.ask())
        self.transport.assert_not_called()

    def test_fixed_direct_transport_and_http_errors(self):
        # Unit-test the real wire adapter with a mock HTTPS connection, never a socket.
        original_send = self.scope_test_send
        for status, mime, chunks, result in [(200,"application/json",[b"ok",b""],b"ok"),
                (200,"application/json",[b"x" * (provider.MAX_REPLY+1)],None),
                (200,"text/html",[],None),(302,"application/json",[],None),
                (401,"application/json",[],None),(429,"application/json",[],None),(500,"application/json",[],None)]:
            response = Mock(); response.status = status
            response.headers = Message(); response.headers["Content-Type"] = mime
            response.read1.side_effect = chunks
            with patch.object(provider.http.client, "HTTPSConnection") as connector:
                conn = connector.return_value
                conn.getresponse.return_value.__enter__.return_value = response
                self.assertEqual(original_send("fake-test", b"{}"), result)
                self.assertEqual(connector.call_args.args, ("api.openai.com",))
                self.assertTrue(connector.call_args.kwargs["context"].check_hostname)
                self.assertEqual(connector.call_args.kwargs["context"].verify_mode, provider.ssl.CERT_REQUIRED)
                self.assertEqual(connector.call_args.kwargs["timeout"], provider.TIMEOUT)
                self.assertEqual(conn.request.call_args.args, ("POST","/v1/responses"))
                self.assertEqual(conn.request.call_count, 1)

    def test_slow_provider_uses_remaining_response_window(self):
        response = Mock(status=200)
        response.headers = Message()
        response.headers["Content-Type"] = "application/json"
        response.read1.side_effect = [b"ok", b""]
        with patch.object(provider.http.client, "HTTPSConnection") as connector, \
                patch.object(provider.time, "monotonic", side_effect=[100, 107, 108]):
            conn = connector.return_value
            conn.getresponse.return_value.__enter__.return_value = response
            self.assertEqual(self.scope_test_send("fake-test", b"{}"), b"ok")
            self.assertEqual([c.args[0] for c in conn.sock.settimeout.call_args_list], [16,9,8])
            self.assertEqual(conn.request.call_count, 1)

    scope_test_send = staticmethod(provider.send)


if __name__ == "__main__":
    unittest.main()
