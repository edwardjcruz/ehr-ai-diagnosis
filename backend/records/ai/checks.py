"""Checks that don't rely on the model."""

import re

NUMBER = re.compile(r"\d+(?:\.\d+)?")

# Phrases that may describe an emergency. A match adds the emergency notice and never blocks
# the answer, so a false match costs little.
URGENT = re.compile(
    r"chest (?:pain|pressure|tightness)|heart attack|stroke\b"
    r"|(?:can(?:'|’)?t|cannot|trouble|difficulty|hard to|struggling to) breath"
    r"|short(?:ness)? of breath|overdos|suicid|kill myself|end my life|hurt(?:ing)? myself"
    r"|self[- ]harm|want to die|passed out|fainted|unconscious|seizure|severe bleeding"
    r"|(?:won(?:'|’)?t|can(?:'|’)?t) stop bleeding|cough(?:ing)? (?:up )?blood|vomit(?:ing)? blood"
    r"|throat (?:is )?(?:closing|swelling)|anaphyla|face (?:is )?droop|slurred speech"
    r"|sudden(?:ly)? (?:numb|weak|vision|confus)|worst headache",
    re.IGNORECASE,
)


def mentions_emergency(question):
    return bool(URGENT.search(question))


def numbers(text):
    return {float(number) for number in NUMBER.findall(text)}


def supported_statements(statements, context):
    """Keep statements whose sources exist and contain every number in the statement."""
    kept = []
    for statement in statements:
        text = statement["text"].strip()
        sources = list(dict.fromkeys(statement["sources"]))
        if not text or not sources or any(source not in context.sources for source in sources):
            continue
        evidence = set().union(*(numbers(context.lines[source]) for source in sources))
        if numbers(text) <= evidence:
            kept.append({"text": text, "sources": [context.sources[s] for s in sources]})
    return kept
