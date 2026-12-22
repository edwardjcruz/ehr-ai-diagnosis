"""Rebuild backend/demo_data from the public SMART Health IT sandbox.

The sandbox publishes patients made by Synthea, a synthetic patient generator. Anyone can
write to that server, so this script keeps only resources with the original Synthea tag that
belong to the chosen patient, and copies only the fields listed here. For Maya Patel it also
adds handwritten synthetic records, which carry the "handwritten" tag.

Usage: python tools/build_demo_data.py   (needs network access; review the diff afterwards)
"""

import base64
import json
import re
import urllib.request
from pathlib import Path

SANDBOX = "https://r4.smarthealthit.org"
OUTPUT = Path(__file__).resolve().parent.parent / "backend" / "demo_data"
SYNTHEA_TAG = "synthea-5-2019"
# Every date is stored relative to this day. The loader moves it to today.
ANCHOR = "2021-08-20"
EARLIEST = "2011-01-01"

FIELDS = {
    "Encounter": ["status", "class", "type", "period", "reasonCode"],
    "Condition": [
        "clinicalStatus", "verificationStatus", "code", "onsetDateTime", "abatementDateTime",
        "recordedDate",
    ],
    "AllergyIntolerance": [
        "clinicalStatus", "verificationStatus", "criticality", "code", "recordedDate",
    ],
    "MedicationRequest": ["status", "intent", "medicationCodeableConcept", "authoredOn"],
    "Immunization": ["status", "vaccineCode", "occurrenceDateTime"],
    "DiagnosticReport": ["status", "category", "code", "effectiveDateTime", "result"],
    "Observation": [
        "status", "category", "code", "effectiveDateTime", "valueQuantity",
        "valueCodeableConcept", "component",
    ],
}  # fmt: skip
ALWAYS_KEEP = {"Condition", "AllergyIntolerance"}
# Pregnancy care and contraception would dominate these lists, so leave them out.
LEAVE_OUT = re.compile(
    r"pregnan|natal|obstetric|eclampsia|28 day pack|91 day pack|vaginal ring|drug implant"
    r"|medroxyprogesterone|intrauterine|pain severity",
    re.IGNORECASE,
)

PATIENTS = [
    {
        "key": "maya-patel",
        "sandbox_id": "5fbee500-9b99-4dad-bce4-0a4de9f9f3b9",
        "given": "Maya",
        "family": "Patel",
        "source": ("Maple Clinic", "Primary care"),
    },
    {
        "key": "dedra-bergnaum",
        "sandbox_id": "a5d58f24-9689-4a44-a377-32708cae064c",
        "given": "Dedra",
        "family": "Bergnaum",
        "source": ("Lakeside Family Practice", "Primary care"),
    },
    {
        "key": "jenee-turcotte",
        "sandbox_id": "cc97102a-a0ce-4d18-acd3-9229b47c31c0",
        "given": "Jenee",
        "family": "Turcotte",
        "source": ("Lakeside Family Practice", "Primary care"),
    },
]


def fetch(patient_id):
    url = f"{SANDBOX}/Patient/{patient_id}/$everything?_count=2000"
    resources = []
    while url:
        with urllib.request.urlopen(url, timeout=90) as response:
            bundle = json.load(response)
        resources += [entry["resource"] for entry in bundle.get("entry", [])]
        links = {link["relation"]: link["url"] for link in bundle.get("link", [])}
        url = links.get("next")
        if url and not url.startswith(SANDBOX):
            raise ValueError(f"Unexpected next link: {url}")
    return resources


def day(resource):
    period = resource.get("period", {}).get("start")
    keys = ("effectiveDateTime", "authoredOn", "occurrenceDateTime", "onsetDateTime")
    return period or next((resource[key] for key in keys if key in resource), "")


def label(resource):
    concepts = [resource.get("code"), resource.get("medicationCodeableConcept")]
    concepts += resource.get("type", []) if resource["resourceType"] == "Encounter" else []
    concepts += resource.get("reasonCode", [])
    return " ".join(json.dumps(concept) for concept in concepts if concept)


def rounded(value):
    """Synthea writes 15 decimals. Labs report one or two."""
    if isinstance(value, dict):
        return {key: rounded(item) for key, item in value.items()}
    if isinstance(value, list):
        return [rounded(item) for item in value]
    return round(value, 1) if isinstance(value, float) else value


def clean(resource, patient_id, fhir_patient):
    """Return the resource with only known fields, or None to leave it out."""
    kind = resource["resourceType"]
    if kind not in FIELDS:
        return None
    tags = {tag.get("code") for tag in resource.get("meta", {}).get("tag", [])}
    subject = resource.get("subject") or resource.get("patient") or {}
    if SYNTHEA_TAG not in tags or subject.get("reference") != f"Patient/{patient_id}":
        return None
    if LEAVE_OUT.search(label(resource)):
        return None
    # Synthea leaves a treated appendicitis active for life.
    if kind == "Condition" and re.search(
        r"appendicitis|rupture of appendix", label(resource), re.I
    ):
        return None
    active_medication = kind == "MedicationRequest" and resource.get("status") == "active"
    if kind not in ALWAYS_KEEP and not active_medication and day(resource) < EARLIEST:
        return None
    result = {
        "resourceType": kind,
        "id": resource["id"],
        "meta": {"tag": [{"system": "https://smarthealthit.org/tags", "code": SYNTHEA_TAG}]},
    }
    result |= {field: resource[field] for field in FIELDS[kind] if field in resource}
    result["patient" if kind in ("AllergyIntolerance", "Immunization") else "subject"] = {
        "reference": f"Patient/{fhir_patient}"
    }
    return rounded(result)


LOINC = "http://loinc.org"
UCUM = "http://unitsofmeasure.org"
MAYA = {"reference": "Patient/maya-patel"}
CHEN = {"display": "Dr. Sarah Chen"}
OKAFOR = {"display": "Dr. Daniel Okafor"}
HANDWRITTEN = {"tag": [{"system": "https://havenchart.example/tags", "code": "handwritten"}]}


def handwritten(kind, fhir_id, **fields):
    return {"resourceType": kind, "id": fhir_id, "meta": HANDWRITTEN, **fields}


def lab(fhir_id, when, code, name, value, unit, low=None, high=None):
    limits = {}
    if low is not None:
        limits["low"] = {"value": low, "unit": unit, "system": UCUM, "code": unit}
    if high is not None:
        limits["high"] = {"value": high, "unit": unit, "system": UCUM, "code": unit}
    return handwritten(
        "Observation",
        fhir_id,
        status="final",
        category=[{"coding": [{"code": "laboratory", "display": "Laboratory"}]}],
        code={"coding": [{"system": LOINC, "code": code, "display": name}], "text": name},
        subject=MAYA,
        effectiveDateTime=when,
        valueQuantity={"value": value, "unit": unit, "system": UCUM, "code": unit},
        referenceRange=[limits],
    )


def panel(fhir_id, when, code, name, results):
    observations = [lab(f"{fhir_id}-{suffix}", when, *rest) for suffix, *rest in results]
    report = handwritten(
        "DiagnosticReport",
        fhir_id,
        status="final",
        category=[{"coding": [{"code": "LAB", "display": "Laboratory"}]}],
        code={"coding": [{"system": LOINC, "code": code, "display": name}], "text": name},
        subject=MAYA,
        effectiveDateTime=when,
        performer=[{"display": "Maple Clinic Laboratory"}],
        result=[{"reference": f"Observation/{o['id']}"} for o in observations],
    )
    return [report, *observations]


def metabolic_panel(number, when, glucose, creatinine, alt, ast):
    results = [
        ("glucose", "2345-7", "Glucose", glucose, "mg/dL", 70, 99),
        ("urea", "3094-0", "Urea nitrogen", 13, "mg/dL", 7, 20),
        ("creatinine", "2160-0", "Creatinine", creatinine, "mg/dL", 0.5, 1.1),
        ("sodium", "2951-2", "Sodium", 139, "mmol/L", 135, 145),
        ("potassium", "2823-3", "Potassium", 4.2, "mmol/L", 3.5, 5.1),
        ("calcium", "17861-6", "Calcium", 9.4, "mg/dL", 8.5, 10.2),
        ("albumin", "1751-7", "Albumin", 4.4, "g/dL", 3.5, 5.0),
        ("alt", "1742-6", "Alanine aminotransferase (ALT)", alt, "U/L", 7, 35),
        ("ast", "1920-8", "Aspartate aminotransferase (AST)", ast, "U/L", 8, 33),
    ]
    return panel(f"cmp-{number}", when, "24323-8", "Comprehensive metabolic panel", results)


def lipid_panel(number, when, total, hdl, triglycerides, ldl):
    results = [
        ("total", "2093-3", "Total Cholesterol", total, "mg/dL", None, 199),
        ("hdl", "2085-9", "High Density Lipoprotein Cholesterol", hdl, "mg/dL", 50, None),
        ("triglycerides", "2571-8", "Triglycerides", triglycerides, "mg/dL", None, 149),
        ("ldl", "18262-6", "Low Density Lipoprotein Cholesterol", ldl, "mg/dL", None, 129),
    ]
    return panel(f"lipids-{number}", when, "57698-3", "Lipid Panel", results)


def vitals(number, when, systolic, diastolic, heart_rate):
    category = [{"coding": [{"code": "vital-signs", "display": "Vital signs"}]}]

    def part(code, name, value):
        return {
            "code": {"coding": [{"system": LOINC, "code": code, "display": name}]},
            "valueQuantity": {"value": value, "unit": "mmHg", "system": UCUM, "code": "mm[Hg]"},
        }

    return [
        handwritten(
            "Observation",
            f"bp-{number}",
            status="final",
            category=category,
            code={
                "coding": [{"system": LOINC, "code": "85354-9", "display": "Blood pressure"}],
                "text": "Blood Pressure",
            },
            subject=MAYA,
            effectiveDateTime=when,
            component=[
                part("8480-6", "Systolic", systolic),
                part("8462-4", "Diastolic", diastolic),
            ],
        ),
        handwritten(
            "Observation",
            f"hr-{number}",
            status="final",
            category=category,
            code={
                "coding": [{"system": LOINC, "code": "8867-4", "display": "Heart rate"}],
                "text": "Heart rate",
            },
            subject=MAYA,
            effectiveDateTime=when,
            valueQuantity={"value": heart_rate, "unit": "bpm", "system": UCUM, "code": "/min"},
        ),
    ]


def visit(fhir_id, when, name, clinician, reason):
    return handwritten(
        "Encounter",
        fhir_id,
        status="finished",
        type=[{"text": name}],
        subject=MAYA,
        participant=[{"individual": clinician}],
        period={"start": when},
        reasonCode=[{"text": reason}],
    )


def note(fhir_id, when, title, author, text):
    data = base64.b64encode(text.strip().encode()).decode()
    return handwritten(
        "DocumentReference",
        fhir_id,
        status="current",
        type={"text": "Clinical note"},
        description=title,
        subject=MAYA,
        date=when,
        author=[author],
        content=[{"attachment": {"contentType": "text/plain", "data": data}}],
    )


VISIT_SUMMARY = """
Reason for visit: annual physical.

Maya feels well overall. Palpitations from earlier this year have not come back. She takes a
daily walk of about 30 minutes and has never smoked. Seasonal allergies are controlled with
diphenhydramine as needed.

Blood pressure was 118/76 and heart rate was 72.

Plan: repeat a comprehensive metabolic panel and a lipid panel. Review the results together at
the follow-up visit.
"""

CARDIOLOGY_NOTE = """
Reason for visit: follow-up for palpitations.

Maya reports no palpitations in the past two months. She has had no chest pain and no fainting.
A 12-lead ECG today showed normal sinus rhythm. A 48-hour heart monitor worn last month showed
occasional extra beats and no sustained rhythm problem.

Plan: no new medication. Return to cardiology only if palpitations come back. Continue routine
care with Dr. Chen.
"""


def maya_maple_clinic():
    return [
        *metabolic_panel(1, "2020-08-05", 88, 0.7, 24, 21),
        *metabolic_panel(2, "2021-02-12", 90, 0.8, 31, 24),
        *metabolic_panel(3, "2021-08-18", 92, 0.8, 48, 30),
        *lipid_panel(1, "2020-08-05", 188, 56, 90, 114),
        *lipid_panel(2, "2021-08-18", 198, 50, 70, 134),
        *vitals(1, "2020-11-17", 124, 80, 76),
        *vitals(2, "2021-02-12", 121, 78, 74),
        *vitals(3, "2021-05-14", 123, 79, 73),
        *vitals(4, "2021-08-13", 118, 76, 72),
        visit("visit-physical", "2021-08-13", "Annual physical", CHEN, "Routine check-up"),
        note("note-physical", "2021-08-13", "Annual physical visit summary", CHEN, VISIT_SUMMARY),
        handwritten(
            "Appointment",
            "appointment-follow-up",
            status="booked",
            description="Follow-up visit",
            start="2021-09-03T10:30:00",
            participant=[{"actor": CHEN, "status": "accepted"}],
        ),
    ]


def maya_allied_health():
    title = "Cardiology follow-up note"
    return [
        visit("visit-cardiology", "2021-07-28", "Cardiology follow-up", OKAFOR, "Palpitations"),
        note("note-cardiology", "2021-07-28", title, OKAFOR, CARDIOLOGY_NOTE),
    ]


def build(person):
    resources = fetch(person["sandbox_id"])
    original = next(
        r for r in resources if r["resourceType"] == "Patient" and r["id"] == person["sandbox_id"]
    )
    cleaned = [clean(r, person["sandbox_id"], person["key"]) for r in resources]
    name, specialty = person["source"]
    connections = [
        {"name": name, "specialty": specialty, "resources": [r for r in cleaned if r]},
    ]
    if person["key"] == "maya-patel":
        connections[0]["resources"] += maya_maple_clinic()
        connections.append(
            {
                "name": "Allied Health",
                "specialty": "Cardiology",
                "resources": maya_allied_health(),
            }
        )
    return {
        "key": person["key"],
        "anchor": ANCHOR,
        "patient": {
            "resourceType": "Patient",
            "id": person["key"],
            "name": [{"use": "official", "given": [person["given"]], "family": person["family"]}],
            "gender": original["gender"],
            "birthDate": original["birthDate"],
        },
        "connections": connections,
    }


if __name__ == "__main__":
    for person in PATIENTS:
        data = build(person)
        path = OUTPUT / f"{person['key']}.json"
        path.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
        print(path.name, [len(c["resources"]) for c in data["connections"]])
