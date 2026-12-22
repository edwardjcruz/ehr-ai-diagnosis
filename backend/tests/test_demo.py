import json
from datetime import date, timedelta

import pytest

from records.demo import DEMO_DIR, load_all_demo_patients, load_demo_patient, shift_dates
from records.models import Patient, Record

pytestmark = pytest.mark.django_db


def test_shifts_dates_at_any_depth_and_leaves_other_text():
    before = {"a": ["2021-08-20T10:30:00Z", "2021-08-20"], "b": "Seen 2021-08-20", "c": 3}

    assert shift_dates(before, 1) == {
        "a": ["2021-08-21T10:30:00Z", "2021-08-21"],
        "b": "Seen 2021-08-20",
        "c": 3,
    }


def test_loads_every_bundled_patient_twice_without_duplicates():
    load_all_demo_patients()
    first = dict(Record.objects.values_list("fhir_id", "id"))
    load_all_demo_patients()

    assert Patient.objects.count() == 3
    # Record ids stay the same, so links keep working.
    assert dict(Record.objects.values_list("fhir_id", "id")) == first


def test_mayas_story_is_current():
    today = date(2027, 3, 10)
    data = json.loads((DEMO_DIR / "maya-patel.json").read_text())
    patient = load_demo_patient(data, today=today)
    records = Record.objects.filter(connection__patient=patient)

    flagged = records.exclude(flag__in=["", "normal"])
    assert {(r.code, r.flag, r.date) for r in flagged} == {
        ("18262-6", "high", today - timedelta(days=2)),
        ("1742-6", "high", today - timedelta(days=2)),
    }
    assert records.get(category="appointment").date == today + timedelta(days=14)


def test_ldl_belongs_to_the_lipid_panel():
    load_all_demo_patients()
    reports = Record.objects.filter(resource_type="DiagnosticReport")
    ldl = set(Record.objects.filter(code="18262-6").values_list("fhir_id", flat=True))

    for report in reports.filter(connection__patient__demo_key="maya-patel"):
        results = {item["reference"].split("/")[1] for item in report.raw["result"]}
        assert bool(results & ldl) == (report.title == "Lipid Panel")


def test_a_panel_is_listed_and_its_results_are_not():
    load_all_demo_patients()

    assert not Record.objects.filter(resource_type="Observation", code="18262-6", listed=True)
    assert not Record.objects.filter(resource_type="DiagnosticReport", listed=False)
