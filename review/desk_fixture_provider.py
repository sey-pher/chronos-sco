"""Brave fixture adapter over stdin. Mock only mounted files and the OpenAI transport."""
import json
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "sam"))
import desk_bridge
import desk_provider


def synthetic_response(_test_key, body):
    outbound = json.loads(body)
    assert outbound["model"] == "gpt-6.1-terra" and outbound["reasoning"] == {"effort":"none"}
    assert outbound["store"] is False and outbound["tools"] == []
    projected = json.loads(outbound["input"])
    assert set(projected) == {"cues", "context"}
    labels = outbound["text"]["format"]["schema"]["properties"]["choice"]["enum"]
    candidates = [s for s in labels if s != "__abstain__"]
    label = candidates[0] if len(candidates) == 1 else "__abstain__"
    focus = set(projected["cues"]) & {"coverage_focus", "list_focus"}
    if set(candidates) == {"severe_coverage_summary", "severe_affected_orders"}:
        if focus == {"coverage_focus"}:
            label = "severe_coverage_summary"
        elif focus == {"list_focus"}:
            label = "severe_affected_orders"
    content = [{"type":"output_text","text":json.dumps({"choice":label})}]
    return json.dumps({"status":"completed","output":[{"type":"message","role":"assistant",
                      "status":"completed","content":content}]}).encode()


def main():
    raw = sys.stdin.read(1025)
    catalog = json.loads((ROOT / "web/desk-language.json").read_text(encoding="utf-8"))
    settings = dict(enabled=True, model="gpt-6.1-terra", calls_per_minute=2, calls_per_day=2,
                    calls_total=2, max_input_tokens=4096, max_output_tokens=64, tokens_total=10000,
                    budget_micro_usd=1000, input_micro_usd_per_million=1000, output_micro_usd_per_million=1000)
    with tempfile.TemporaryDirectory() as name:
        d = Path(name)
        (d / "config").write_text(json.dumps(settings))
        (d / "test-key").write_text("only-a-fixture-no-api")
        with patch.object(desk_bridge, "load_catalog", return_value=catalog), \
             patch.multiple(desk_provider, CONFIG=d/"config", KEY=d/"test-key", LEDGER=d/"ledger"/"quota.db",
                            send=synthetic_response):
            print(json.dumps({"choice":desk_bridge.resolve(raw)}))


if __name__ == "__main__":
    main()
