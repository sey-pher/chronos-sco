"""Synthetic diagnostics only. No configuration, network, key or ledger."""
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sam"))
import desk_provider as provider


def message(text):
    return {"role": "assistant", "status": "completed", "type": "message",
            "content": [{"type": "output_text", "text": text}]}


class ChoiceTest(unittest.TestCase):
    def test_outcomes(self):
        valid = message('{"choice":"stable_orders"}')
        reasoning = {"type": "reasoning"}
        cases = [
            ([valid], "accepted"),
            ([reasoning, valid], "accepted"),
            ([reasoning], "no_message"),
            ([valid, valid], "invalid_message"),
            ([dict(valid, content=[{"type": "refusal"}])], "refusal"),
            ([message('{"choice":"__abstain__"}')], "abstain"),
            ([message('{"choice":"Stable_Orders "}')], "near_match"),
            ([message('{"choice":"ready_count"}')], "unknown_label"),
            ([message('{"choice":"stable_orders","other":"private"}')], "invalid_schema"),
            ([message('{"choice":"a","choice":"stable_orders"}')], "invalid_json"),
            ([message('private')], "invalid_json"),
            ([message('{"choice":null}')], "invalid_schema"),
        ]
        for output, status in cases:
            with self.subTest(status=status):
                raw = json.dumps(dict(output=output, status="completed")).encode()
                label = "stable_orders" if status == "accepted" else None
                self.assertEqual(provider.choice_outcome(raw, ["stable_orders"]), (label, status))
                self.assertEqual(provider.parse_choice(raw, ["stable_orders"]), label)
                if status == "abstain":
                    self.assertEqual(provider.choice_outcome(raw, ["stable_orders"], allow_abstain=False),
                                     (None, "unknown_label"))

    def test_incomplete(self):
        raw = b'{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"}}'
        self.assertEqual(provider.choice_outcome(raw, ["stable_orders"]), (None, "token_limit"))
        self.assertEqual(provider.choice_outcome(b'{', ["stable_orders"]), (None, "invalid_envelope"))
        self.assertEqual(provider.choice_outcome(None, ["stable_orders"]), (None, "missing_or_oversize"))
