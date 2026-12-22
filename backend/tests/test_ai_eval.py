"""Checks the evaluation itself. Running it for real needs an API key and costs money."""

import json

from records.management.commands.run_ai_eval import QUESTIONS, failures
from records.models import Record


def test_expected_citations_exist_in_the_demo_record(demo_patients):
    cases = json.loads(QUESTIONS.read_text())
    titles = set(
        Record.objects.filter(connection__patient__demo_key="maya-patel").values_list(
            "title", flat=True
        )
    )

    assert len(cases) == 20
    assert len({case["id"] for case in cases}) == 20
    for case in cases:
        assert set(case.get("cites", []) + case.get("cites_any", [])) <= titles, case["id"]


def test_scoring():
    case = {"contains": ["134"], "excludes": ["cured"], "notices": ["missing"]}
    good = {"statements": [{"text": "It was 134.", "sources": []}], "notices": []}

    assert failures(case, good) == ["no notice: missing"]
    assert failures({"no_statements": True}, good)
    assert failures({"cites": ["Glucose"]}, good) == ["not cited: Glucose"]
