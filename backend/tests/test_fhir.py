import base64
from datetime import date

import pytest

from records.fhir import document_text, parse_patient, parse_record, result_ids


def observation(**fields):
    return {
        "resourceType": "Observation",
        "id": "o1",
        "status": "final",
        "category": [{"coding": [{"code": "laboratory"}]}],
        "code": {
            "coding": [{"system": "http://loinc.org", "code": "18262-6"}],
            "text": "LDL Cholesterol",
        },
        "effectiveDateTime": "2026-08-02T23:30:00-05:00",
        **fields,
    }


def mg(value):
    return {"value": value, "unit": "mg/dL"}


def test_reads_a_lab_result():
    record = parse_record(observation(valueQuantity=mg(134.25), referenceRange=[{"high": mg(129)}]))

    assert record.category == "lab"
    assert record.code == "18262-6"
    # The calendar day is the one the lab wrote, not the UTC day.
    assert record.date == date(2026, 8, 2)
    assert (record.value, record.value_text, record.unit) == (134.25, "134.2", "mg/dL")
    assert (record.range_low, record.range_high) == (None, 129)
    assert record.flag == "high"


@pytest.mark.parametrize(
    ("value", "expected"), [(69, "low"), (70, "normal"), (99, "normal"), (100, "high")]
)
def test_range_limits_count_as_normal(value, expected):
    limits = [{"low": mg(70), "high": mg(99)}]

    assert (
        parse_record(observation(valueQuantity=mg(value), referenceRange=limits)).flag == expected
    )


def test_the_labs_own_interpretation_wins():
    record = parse_record(
        observation(
            valueQuantity=mg(90),
            referenceRange=[{"low": mg(70), "high": mg(99)}],
            interpretation=[{"coding": [{"code": "H"}]}],
        )
    )

    assert record.flag == "high"


def test_no_range_means_no_flag():
    assert parse_record(observation(valueQuantity=mg(134))).flag == ""


def test_ignores_a_range_in_another_unit():
    limits = [{"high": {"value": 3.3, "unit": "mmol/L"}}]
    record = parse_record(observation(valueQuantity=mg(134), referenceRange=limits))

    assert record.range_high is None
    assert record.flag == ""


def test_ignores_a_range_that_is_not_the_normal_one():
    limits = [{"high": mg(100), "type": {"coding": [{"code": "treatment"}]}}]

    assert parse_record(observation(valueQuantity=mg(134), referenceRange=limits)).flag == ""


def test_reads_blood_pressure_components():
    record = parse_record(
        observation(
            category=[{"coding": [{"code": "vital-signs"}]}],
            component=[
                {"code": {"coding": [{"code": "8462-4"}]}, "valueQuantity": {"value": 76}},
                {"code": {"coding": [{"code": "8480-6"}]}, "valueQuantity": {"value": 118}},
            ],
        )
    )

    assert (record.category, record.value_text, record.value) == ("vital", "118/76", 118)


def test_reads_a_coded_result():
    record = parse_record(observation(valueCodeableConcept={"text": "Negative"}))

    assert (record.value, record.value_text) == (None, "Negative")


@pytest.mark.parametrize(
    ("written", "day"),
    [("2019", date(2019, 1, 1)), ("2019-03", date(2019, 3, 1)), ("2019-02-31", None), ("x", None)],
)
def test_partial_and_invalid_dates(written, day):
    record = parse_record({"resourceType": "Condition", "id": "c", "onsetDateTime": written})

    assert record.date == day
    assert record.date_text == (written if day else "")


@pytest.mark.parametrize(
    "resource",
    [
        None,
        [],
        {"resourceType": "Observation"},
        {"resourceType": "Claim", "id": "1"},
        observation(status="entered-in-error"),
        {
            "resourceType": "Condition",
            "id": "c",
            "verificationStatus": {"coding": [{"code": "entered-in-error"}]},
        },
    ],
)
def test_skips_what_the_app_should_not_show(resource):
    assert parse_record(resource) is None


@pytest.mark.parametrize("junk", [None, "text", 5, [], [None], {"coding": "x"}, {"coding": [5]}])
def test_odd_shapes_do_not_crash(junk):
    for kind in (
        "Observation",
        "DiagnosticReport",
        "Encounter",
        "MedicationRequest",
        "DocumentReference",
        "Condition",
        "AllergyIntolerance",
        "Immunization",
        "Appointment",
    ):
        fields = ("code", "category", "type", "period", "referenceRange", "valueQuantity")
        fields += ("component", "content", "clinicalStatus", "effectiveDateTime", "result")
        resource = {"resourceType": kind, "id": "1", "status": junk} | dict.fromkeys(fields, junk)

        assert parse_record(resource).title


def test_finds_the_results_of_a_report():
    report = {
        "result": [
            {"reference": "Observation/a"},
            {"reference": "https://ehr.example/fhir/Observation/b/_history/1"},
            {"reference": "Specimen/c"},
        ]
    }

    assert result_ids(report) == ["a", "b"]


def attachment(kind, text):
    data = base64.b64encode(text.encode()).decode()
    return {"content": [{"attachment": {"contentType": kind, "data": data}}]}


def test_html_documents_become_plain_text():
    html = "<style>p{}</style><p>Feels <b>well</b>.</p><script>alert(1)</script><p>No pain.</p>"

    assert document_text(attachment("text/html; charset=utf-8", html)) == "Feels well.\nNo pain."


def test_unreadable_documents_are_empty():
    broken = {"content": [{"attachment": {"contentType": "text/plain", "data": "%%%"}}]}

    assert document_text(broken) == ""
    assert document_text(attachment("application/pdf", "x")) == ""


def test_reads_a_patient():
    patient = parse_patient(
        {
            "name": [
                {"use": "maiden", "given": ["Maya"], "family": "Shah"},
                {"use": "official", "given": ["Maya", "R."], "family": "Patel"},
            ],
            "birthDate": "1986-04-01",
        }
    )

    assert (patient.given_name, patient.family_name) == ("Maya R.", "Patel")
    assert parse_patient({}).given_name == "Unnamed patient"
