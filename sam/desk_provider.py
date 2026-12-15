"""Optional, bounded intent selector. Every unavailable or invalid result falls back locally."""

import http.client
import logging
import json
import os
from pathlib import Path
import re
import sqlite3
import ssl
import time
from contextlib import closing


CONFIG = Path("/run/secrets/chronos_openai_config")
KEY = Path("/run/secrets/chronos_openai_key")
LEDGER = Path("/external/dur/chronos-desk-budget/ledger.sqlite3")
HOST = "api.openai.com"
TIMEOUT = 4
RESPONSE_SECONDS = 16
MAX_REPLY = 16384
ABSTAIN = "__abstain__"

# Limits, not provider prices. Operators supply conservative current rates.
BOUNDS = {
    "calls_per_minute": (1, 60), "calls_per_day": (1, 1000), "calls_total": (1, 10000),
    "max_input_tokens": (512, 8192), "max_output_tokens": (16, 512),
    "tokens_total": (1, 100000000), "budget_micro_usd": (1, 1000000000),
    "input_micro_usd_per_million": (1, 1000000000),
    "output_micro_usd_per_million": (1, 1000000000),
}


def bounded_file(path, limit):
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("File exceeds size limit")
    return raw


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON field")
        result[key] = value
    return result


def load_config():
    config = json.loads(bounded_file(CONFIG, 4096), object_pairs_hook=unique_fields)
    if not isinstance(config, dict) or set(config) != set(BOUNDS) | {"enabled", "model"}:
        return None
    if config["enabled"] is not True:
        return None
    model = config["model"]
    if not isinstance(model, str) or not re.fullmatch(r"gpt-[a-z0-9]+(?:[.-][a-z0-9]+)*", model) or len(model) > 64:
        return None
    for name, (minimum, maximum) in BOUNDS.items():
        value = config[name]
        if type(value) is not int or not minimum <= value <= maximum:
            return None
    return config


def validated_projection(projected, choices):
    # Repeat the check at the outbound boundary. Only symbols from the mounted
    # application catalog can cross it, never prose, identifiers or SCO records.
    if not isinstance(choices, (list, tuple)) or not 1 <= len(choices) <= 64:
        return None
    if any(not isinstance(choice, str) for choice in choices) or len(set(choices)) != len(choices):
        return None
    from desk_bridge import candidates, load_catalog

    authorized = candidates(projected, load_catalog())
    if ABSTAIN in choices or set(authorized) != set(choices):
        return None
    key = "scope" if "scope" in projected else "cues"
    return {"context": projected["context"], key: list(projected[key])}


def request_body(config, projection, choices):
    # "uncertain" is the explicit abstention for population scope. Do not
    # turn a model's uncertainty into an apparent provider outage.
    labels = sorted(choices) + ([] if "scope" in projection else [ABSTAIN])
    terra = config["model"] == "gpt-6.1-terra"
    prompt = ("Interpret ordered warehouse concepts, not a bag of words. Determine whether the original "
              "urgent order membership and demand are unchanged, changed, or uncertain. POSITIVE means "
              "a nonzero quantity, not a specific number. BREAK separates clauses. A negated universal, "
              "upper bound, partial subset or unchanged count alone cannot establish identity. Exceptions "
              "or even one replacement change it. Zero replacements alone means unchanged. A coverage "
              "question with no changes refers to the current set. Context revised stays uncertain unless "
              "the original set is explicitly requested. Return one label only, never calculate coverage."
              if "scope" in projection else
              "Choose the warehouse intent label best supported by the topic and cues. "
              "Choose __abstain__ if the choice is unclear.")
    # A time cue in an active call plan replaces the available minutes.
    # No order data or previous turns are needed for this distinction.
    if terra and "cues" in projection and any(
            re.fullmatch(r"(?:call|budget)_\d+", option) for option in choices):
        prompt = (
            "Classify the available time for a supplier call plan. The input is normalized, "
            "not a transcript. minutes_N is the total time available in minutes. "
            "With outreach, use call_N. In context calls, a minutes_N cue alone is a "
            "follow-up replacing the previous time limit: use budget_N. Match N exactly. "
            "Return only the matching allowed choice. Use __abstain__ if the cues conflict "
            "or no allowed label matches. Do not select suppliers or compute totals."
        )
    return {
        **({"reasoning": {"effort": "none"}} if terra else {}),
        "model": config["model"], "store": False, "tools": [], "tool_choice": "none",
        "max_output_tokens": config["max_output_tokens"],
        "instructions": prompt,
        "input": json.dumps(projection, separators=(",", ":"), sort_keys=True),
        "text": {"format": {"type": "json_schema", "name": "desk_intent", "strict": True,
            "schema": {"type": "object", "additionalProperties": False, "required": ["choice"],
                       "properties": {"choice": {"type": "string", "enum": labels}}}}},
    }


def reserve(config):
    # Reserve the full ceilings before the network call. No refund on failure:
    # a timed-out request or a crashed worker could already have been billed.
    inputs, outputs = config["max_input_tokens"], config["max_output_tokens"]
    tokens = inputs + outputs
    cost = sum((count * rate + 999999) // 1000000 for count, rate in (
        (inputs, config["input_micro_usd_per_million"]), (outputs, config["output_micro_usd_per_million"])))
    LEDGER.parent.mkdir(mode=0o700, exist_ok=True)
    if LEDGER.parent.is_symlink() or LEDGER.is_symlink():
        return False
    if os.name == "posix" and LEDGER.parent.stat().st_mode & 0o077:
        return False
    with closing(sqlite3.connect(LEDGER, timeout=1.5, isolation_level=None)) as db:
        db.execute("PRAGMA synchronous=FULL")
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS reservations (at INTEGER NOT NULL, tokens INTEGER NOT NULL, cost INTEGER NOT NULL)")
        now = int(time.time())
        day_start = now - now % 86400
        total, used_tokens, used_cost, minute, day, latest = db.execute(
            "SELECT count(*), coalesce(sum(tokens),0), coalesce(sum(cost),0), "
            "coalesce(sum(at > ?),0), coalesce(sum(at >= ?),0), coalesce(max(at),0) FROM reservations",
            (now - 60, day_start)).fetchone()
        if (latest > now or total >= config["calls_total"] or minute >= config["calls_per_minute"]
                or day >= config["calls_per_day"] or used_tokens + tokens > config["tokens_total"]
                or used_cost + cost > config["budget_micro_usd"]):
            return False
        db.execute("INSERT INTO reservations VALUES (?, ?, ?)", (now, tokens, cost))
        db.commit()
    return True


def send(key, payload):
    # HTTPSConnection uses direct TLS, with hostname verification and the OS trust store.
    # No redirect handler, environment proxy, HTTP retry or cookie jar.
    with closing(http.client.HTTPSConnection(HOST, timeout=TIMEOUT, context=ssl.create_default_context())) as connection:
        connection.request("POST", "/v1/responses", body=payload, headers={
            "Authorization": "Bearer " + key, "Content-Type": "application/json", "Accept": "application/json"})
        # Connecting and generating a model response have different latency profiles.
        sock = connection.sock
        deadline = time.monotonic() + RESPONSE_SECONDS
        sock.settimeout(RESPONSE_SECONDS)
        with connection.getresponse() as response:
            if response.status != 200 or response.headers.get_content_type() != "application/json":
                return None
            raw = bytearray()
            while len(raw) <= MAX_REPLY:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                sock.settimeout(remaining)
                part = response.read1(min(4096, MAX_REPLY + 1 - len(raw)))
                if not part:
                    return bytes(raw)
                raw.extend(part)
    return None


def choice_outcome(raw, choices, *, allow_abstain=True):
    """Return a validated label and a fixed diagnostic code. Never retain provider text."""
    if not isinstance(raw, bytes) or len(raw) > MAX_REPLY:
        return None, "missing_or_oversize"
    try:
        envelope = json.loads(raw, object_pairs_hook=unique_fields)
    except (ValueError, RecursionError):
        return None, "invalid_envelope"
    if not isinstance(envelope, dict):
        return None, "invalid_envelope"
    if envelope.get("status") == "incomplete":
        details = envelope.get("incomplete_details")
        capped = isinstance(details, dict) and details.get("reason") == "max_output_tokens"
        return None, "token_limit" if capped else "incomplete"
    if envelope.get("status") != "completed" or envelope.get("error"):
        return None, "provider_error"
    output = envelope.get("output")
    if not isinstance(output, list) or any(not isinstance(row, dict) or
            row.get("type") not in ("reasoning", "message") for row in output):
        return None, "invalid_output"
    messages = [row for row in output if row["type"] == "message"]
    if not messages:
        return None, "no_message"
    if len(messages) != 1 or messages[0].get("role") != "assistant" or messages[0].get("status") != "completed":
        return None, "invalid_message"
    content = messages[0].get("content")
    if not isinstance(content, list) or len(content) != 1 or not isinstance(content[0], dict):
        return None, "invalid_content"
    if content[0].get("type") == "refusal":
        return None, "refusal"
    if content[0].get("type") != "output_text" or not isinstance(content[0].get("text"), str):
        return None, "invalid_content"
    try:
        result = json.loads(content[0]["text"], object_pairs_hook=unique_fields)
    except (ValueError, RecursionError):
        return None, "invalid_json"
    if not isinstance(result, dict) or set(result) != {"choice"} or not isinstance(result["choice"], str):
        return None, "invalid_schema"
    label = result["choice"]
    if label == ABSTAIN:
        return None, "abstain" if allow_abstain else "unknown_label"
    if label in choices:
        return label, "accepted"
    # A near miss is information for tests only. Never coerce it into an allowed action.
    if label.strip().casefold() in choices:
        return None, "near_match"
    return None, "unknown_label"


def parse_choice(raw, choices):
    return choice_outcome(raw, choices)[0]


def _fallback(reason, diagnostics):
    # Only internal fixed categories. Never log exception strings or user input.
    if diagnostics is not None:
        diagnostics["outcome"] = reason
    else:
        try:
            logging.getLogger("chronos.desk").warning("selector fallback: %s", reason)
        except Exception:
            pass
    return None


def choose(projected, choices, *, diagnostics=None):
    """Return one of the proposed catalog labels or None to keep the deterministic response."""
    try:
        config = load_config()
        if config is None:
            return None
        data = validated_projection(projected, choices)
        if data is not None and "scope" in data and config["model"] != "gpt-6.1-terra":
            return None
        if data is None:
            return None
        body = json.dumps(request_body(config, data, choices), ensure_ascii=True, separators=(",", ":")).encode("ascii")
        # Conservative local admission estimate: one token per wire byte plus
        # room for provider message framing; the API does not provide an input-token clamp.
        if len(body) + 512 > config["max_input_tokens"]:
            return None
        key = bounded_file(KEY, 512).decode("ascii").rstrip("\r\n")
        if not re.fullmatch(r"[A-Za-z0-9_-]{12,512}", key) or not reserve(config):
            return None
        raw = send(key, body)
        if raw is None:
            return _fallback("transport_or_invalid_response", diagnostics)
        choice, reason = choice_outcome(raw, choices, allow_abstain="scope" not in data)
        if choice is None:
            return _fallback(reason, diagnostics)
        if diagnostics is not None:
            diagnostics["outcome"] = reason
        return choice
    except TimeoutError:
        return _fallback("timeout", diagnostics)
    except ssl.SSLError:
        return _fallback("tls", diagnostics)
    except http.client.HTTPException:
        return _fallback("http_protocol", diagnostics)
    except (OSError, sqlite3.Error, ValueError, TypeError, KeyError, AttributeError, ImportError,
            OverflowError, RecursionError):
        return _fallback("io_or_configuration", diagnostics)
