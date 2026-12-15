"""Contract tests at the native HTTP/embedded Python boundary, without any API key."""
import json
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sam"))
from desk_bridge import candidates, resolve

CATALOG = json.loads((ROOT / "web/desk-language.json").read_text(encoding="utf-8"))


class BridgeTest(unittest.TestCase):
    def test_classifier_only_receives_known_terms(self):
        seen = []
        def select(projected, labels):
            seen.append((projected, labels))
            return "humidity_reading"
        value = {"context": "none", "cues": ["air_moisture"]}
        self.assertEqual(resolve(json.dumps(value), selector=select, catalog=CATALOG), "humidity_reading")
        self.assertEqual(seen, [(value, ["humidity_reading"])])

    def test_invalid_inputs_never_reach_provider(self):
        values = [
            "", "{", "null", "[]", '{"context":"none","context":"lot","cues":["air_moisture"]}',
            json.dumps({"context":"none","cues":["air_moisture"],"history":[]}),
            json.dumps({"context":"none","cues":["unknown-private-value"]}),
            json.dumps({"context":"none","cues":["minutes_20","minutes_20","outreach"]}),
            json.dumps({"context":"none","cues":["outreach","minutes_20"]}),
            json.dumps({"context":["lot"],"cues":["air_moisture"]}),
            json.dumps({"context":"none","cues":[{"value":"air_moisture"}]}),
            json.dumps({"context":"none","cues":["ready_count"]}),
            json.dumps({"context":"none","cues":["air_moisture","minutes_10"]}),
            json.dumps({"context":"rescue","cues":["coverage_focus","impact","list_focus","severe_hold"]}),
            " " * 1025
        ]
        for body in values:
            with self.subTest(body=body):
                seen = []
                self.assertIsNone(resolve(body, selector=lambda *args: seen.append(args), catalog=CATALOG))
                self.assertEqual(seen, [])

    def test_invalid_or_failed_classifier_gives_no_choice(self):
        body = '{"context":"none","cues":["air_moisture"]}'
        for choice in ("lot_part004", "untrusted text", {"choice":"humidity_reading"}, None):
            self.assertIsNone(resolve(body, selector=lambda *_: choice, catalog=CATALOG))
        def unavailable(*_):
            raise TimeoutError()
        self.assertIsNone(resolve(body, selector=unavailable, catalog=CATALOG))

    def test_second_turn_is_scoped_to_the_prior_topic(self):
        for topic in ["rescue", "resilience"]:
            with self.subTest(topic=topic):
                choices = candidates({"context":topic, "cues":["ready_count"]}, CATALOG)
                self.assertTrue(choices)
                self.assertTrue(all(CATALOG["options"][x]["topic"] == topic for x in choices))


if __name__ == "__main__":
    unittest.main()
