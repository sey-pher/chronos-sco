"""Validate the public vocabulary at the trust boundary before invoking the classifier."""
import json
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def load_catalog():
    # This file is shipped in the read-only application mount, never supplied by a caller.
    with Path("/chronos-web/desk-language.json").open(encoding="utf-8") as stream:
        return json.load(stream)


def candidates(projection, catalog):
    if type(projection) is dict and set(projection) == {"context", "scope"}:
        scope = projection["scope"]
        if (projection["context"] not in ("rescue", "revised") or type(scope) is not list
                or not 1 <= len(scope) <= 48 or "URGENT" not in scope or "COVER" not in scope
                or any(type(c) is not str or c not in catalog.get("scopeSymbols", []) for c in scope)):
            return []
        return ["unchanged", "changed", "uncertain"]
    if type(projection) is not dict or set(projection) != {"context", "cues"}:
        return []
    context, cues = projection["context"], projection["cues"]
    if type(context) is not str or context not in catalog["contexts"]:
        return []
    if type(cues) is not list or not 1 <= len(cues) <= 8:
        return []
    if any(type(cue) is not str for cue in cues) or cues != sorted(set(cues)):
        return []
    selected = set(cues)
    if {"coverage_focus", "list_focus"}.issubset(selected):
        return []
    options = [
        label for label, item in catalog["options"].items()
        if (not item["contexts"] or context in item["contexts"])
        and selected.issubset(item["allowed"])
        and all(selected.intersection(group) for group in item["requires"])
    ]
    # An ambiguous cross-topic projection cannot select a new business question.
    topics = {catalog["options"][label]["topic"] for label in options}
    if len(topics) > 1:
        return [label for label in options if catalog["options"][label]["topic"] == context]
    return options


def distinct_keys(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate field")
    return result


def resolve(raw, *, selector=None, catalog=None):
    if type(raw) is not str or not raw.isascii() or not 1 <= len(raw) <= 1024:
        return None
    try:
        projection = json.loads(raw, object_pairs_hook=distinct_keys)
        options = candidates(projection, load_catalog() if catalog is None else catalog)
        if not options:
            return None
        if selector is None:
            from desk_provider import choose
            selector = choose
        choice = selector(projection, options)
        return choice if type(choice) is str and choice in options else None
    except Exception:
        # Never pass provider diagnostics, user text or credentials to a log or response.
        return None
