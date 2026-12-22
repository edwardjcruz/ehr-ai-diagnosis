"""Reads the FHIR R4 resources this app shows.

Input comes from systems we don't control, so every reader accepts missing or odd fields.
"""

import base64
import binascii
import datetime
import math
import re
from dataclasses import dataclass
from html.parser import HTMLParser

from .models import Record

Category = Record.Category
Flag = Record.Flag

MAX_DOCUMENT_CHARACTERS = 20_000


@dataclass
class ParsedRecord:
    resource_type: str
    fhir_id: str
    category: str
    title: str
    raw: dict
    code: str = ""
    status: str = ""
    date: datetime.date | None = None
    date_text: str = ""
    value: float | None = None
    value_text: str = ""
    unit: str = ""
    range_low: float | None = None
    range_high: float | None = None
    flag: str = ""


@dataclass
class ParsedPatient:
    given_name: str
    family_name: str
    birth_date: datetime.date | None
    gender: str


def as_dict(value):
    return value if isinstance(value, dict) else {}


def as_list(value):
    if isinstance(value, list):
        return value
    return [] if value is None else [value]


def as_text(value):
    return value.strip().replace("\x00", "") if isinstance(value, str) else ""


def first(value):
    return next(iter(as_list(value)), None)


def as_number(value):
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return float(value) if math.isfinite(value) else None


def format_number(value):
    decimals = 2 if abs(value) < 10 else 1
    return f"{value:.{decimals}f}".rstrip("0").rstrip(".")


def concept_text(concept):
    concept = as_dict(concept)
    if text := as_text(concept.get("text")):
        return text
    for coding in as_list(concept.get("coding")):
        if text := as_text(as_dict(coding).get("display")):
            return text
    return ""


def concept_code(concept):
    for coding in as_list(as_dict(concept).get("coding")):
        if code := as_text(as_dict(coding).get("code")):
            return code
    return ""


def codes(concepts):
    """Every code in a list of CodeableConcepts."""
    return {
        as_text(as_dict(coding).get("code"))
        for concept in as_list(concepts)
        for coding in as_list(as_dict(concept).get("coding"))
    }


def tidy_title(text):
    """Drop terminology notation, such as "(disorder)" or "[Mass/volume]"."""
    text = re.sub(r"\s*\((?:disorder|procedure|finding|situation)\)$", "", text)
    text = re.sub(r"\s*\[[^\]]*\]", "", text)
    text = re.sub(r"\s+by Automated count$", "", text)
    return text.strip()[:300]


def parse_date(value):
    """Return (date, text). The text keeps the precision that was written."""
    text = as_text(value)[:10]
    match = re.fullmatch(r"(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?", text)
    if not match:
        return None, ""
    year, month, day = (int(part or 1) for part in match.groups())
    try:
        return datetime.date(year, month, day), text
    except ValueError:
        return None, ""


def display(reference):
    return as_text(as_dict(reference).get("display"))


def parse_patient(resource):
    names = [as_dict(name) for name in as_list(resource.get("name"))]
    name = next((n for n in names if n.get("use") == "official"), names[0] if names else {})
    given = " ".join(filter(None, map(as_text, as_list(name.get("given")))))
    family = as_text(name.get("family"))
    if not given and not family:
        given = as_text(name.get("text")) or "Unnamed patient"
    return ParsedPatient(
        given_name=given[:200],
        family_name=family[:200],
        birth_date=parse_date(resource.get("birthDate"))[0],
        gender=as_text(resource.get("gender"))[:20],
    )


def quantity(value):
    value = as_dict(value)
    number = as_number(value.get("value"))
    unit = as_text(value.get("unit")) or as_text(value.get("code"))
    return number, unit


def blood_pressure(resource):
    """Return (systolic, diastolic), or None when either is missing."""
    found = {}
    for component in as_list(resource.get("component")):
        component = as_dict(component)
        component_codes = codes(component.get("code"))
        number, _ = quantity(component.get("valueQuantity"))
        for code in ("8480-6", "8462-4"):
            if code in component_codes and number is not None:
                found[code] = number
    if len(found) < 2:
        return None
    return found["8480-6"], found["8462-4"]


def read_range(resource, unit):
    """The normal range, only when its unit matches the result's unit."""
    for item in as_list(resource.get("referenceRange")):
        item = as_dict(item)
        kind = codes(item.get("type"))
        if kind and "normal" not in kind:
            continue
        low, low_unit = quantity(item.get("low"))
        high, high_unit = quantity(item.get("high"))
        if any(u and unit and u != unit for u in (low_unit, high_unit)):
            continue
        if low is not None or high is not None:
            return low, high
    return None, None


INTERPRETATIONS = {
    "N": Flag.NORMAL,
    "H": Flag.HIGH,
    "HH": Flag.HIGH,
    "HU": Flag.HIGH,
    "L": Flag.LOW,
    "LL": Flag.LOW,
    "LU": Flag.LOW,
    "A": Flag.ABNORMAL,
    "AA": Flag.ABNORMAL,
}


def read_flag(resource, value, low, high):
    """Prefer the lab's own interpretation, then compare with the range on the result."""
    for code in codes(resource.get("interpretation")):
        if code in INTERPRETATIONS:
            return INTERPRETATIONS[code]
    if value is None or (low is None and high is None):
        return Flag.UNKNOWN
    if low is not None and value < low:
        return Flag.LOW
    if high is not None and value > high:
        return Flag.HIGH
    return Flag.NORMAL


def observation_fields(resource):
    categories = codes(resource.get("category"))
    if "laboratory" in categories:
        category = Category.LAB
    elif "vital-signs" in categories:
        category = Category.VITAL
    else:
        category = Category.OTHER

    fields = {"category": category, "date_source": resource.get("effectiveDateTime")}
    if not fields["date_source"]:
        fields["date_source"] = as_dict(resource.get("effectivePeriod")).get("start")

    if pressure := blood_pressure(resource):
        fields["value"] = pressure[0]
        fields["value_text"] = "/".join(format_number(round(part)) for part in pressure)
        fields["unit"] = "mmHg"
        return fields

    value, unit = quantity(resource.get("valueQuantity"))
    low, high = read_range(resource, unit)
    if value is not None:
        text = format_number(value)
    else:
        text = concept_text(resource.get("valueCodeableConcept")) or as_text(
            resource.get("valueString")
        )
    fields.update(
        value=value,
        value_text=text[:300],
        unit=unit[:60],
        range_low=low,
        range_high=high,
        flag=read_flag(resource, value, low, high),
    )
    return fields


def report_fields(resource):
    is_lab = "LAB" in codes(resource.get("category")) or bool(resource.get("result"))
    return {
        "category": Category.LAB if is_lab else Category.DOCUMENT,
        "date_source": resource.get("effectiveDateTime")
        or as_dict(resource.get("effectivePeriod")).get("start")
        or resource.get("issued"),
    }


def medication_title(resource):
    title = concept_text(resource.get("medicationCodeableConcept"))
    return title or display(resource.get("medicationReference"))


def fields_for(resource):
    """Return the columns for one resource, or None for a type the app doesn't show."""
    kind = resource.get("resourceType")
    code = resource.get("code")
    title = concept_text(code)

    if kind == "Observation":
        fields = observation_fields(resource)
    elif kind == "DiagnosticReport":
        fields = report_fields(resource)
    elif kind == "Encounter":
        code = first(resource.get("type"))
        title = concept_text(code) or "Visit"
        fields = {
            "category": Category.VISIT,
            "date_source": as_dict(resource.get("period")).get("start"),
        }
    elif kind == "MedicationRequest":
        code = resource.get("medicationCodeableConcept")
        title = medication_title(resource)
        fields = {"category": Category.MEDICATION, "date_source": resource.get("authoredOn")}
    elif kind == "DocumentReference":
        code = resource.get("type")
        title = as_text(resource.get("description")) or concept_text(code)
        fields = {"category": Category.DOCUMENT, "date_source": resource.get("date")}
    elif kind == "Condition":
        fields = {
            "category": Category.CONDITION,
            "date_source": resource.get("onsetDateTime") or resource.get("recordedDate"),
            "status": concept_code(resource.get("clinicalStatus")),
        }
    elif kind == "AllergyIntolerance":
        fields = {
            "category": Category.ALLERGY,
            "date_source": resource.get("onsetDateTime") or resource.get("recordedDate"),
            "status": concept_code(resource.get("clinicalStatus")),
        }
    elif kind == "Immunization":
        code = resource.get("vaccineCode")
        title = concept_text(code)
        fields = {
            "category": Category.IMMUNIZATION,
            "date_source": resource.get("occurrenceDateTime"),
        }
    elif kind == "Appointment":
        code = first(resource.get("serviceType"))
        title = as_text(resource.get("description")) or concept_text(code) or "Appointment"
        fields = {"category": Category.APPOINTMENT, "date_source": resource.get("start")}
    else:
        return None

    fields["title"] = tidy_title(title) or "Untitled record"
    fields["code"] = concept_code(code)[:100]
    fields.setdefault("status", as_text(resource.get("status")))
    return fields


def parse_record(resource):
    """Turn a FHIR resource into columns, or None if the app should not show it."""
    resource = as_dict(resource)
    fhir_id = as_text(resource.get("id"))
    if not fhir_id or len(fhir_id) > 64:
        return None
    if resource.get("status") == "entered-in-error":
        return None
    if "entered-in-error" in codes(resource.get("verificationStatus")):
        return None
    fields = fields_for(resource)
    if fields is None:
        return None
    day, day_text = parse_date(fields.pop("date_source"))
    fields["status"] = fields["status"][:40]
    return ParsedRecord(
        resource_type=resource["resourceType"],
        fhir_id=fhir_id,
        date=day,
        date_text=day_text,
        raw=resource,
        **fields,
    )


def result_ids(report):
    """Ids of the observations that a DiagnosticReport contains."""
    ids = []
    for reference in as_list(report.get("result")):
        target = as_text(as_dict(reference).get("reference"))
        if "Observation/" in target:
            ids.append(target.split("Observation/")[-1].split("/")[0])
    return ids


class _TextExtractor(HTMLParser):
    BLOCKS = {"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"}

    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.hidden += 1
        elif tag in self.BLOCKS:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style") and self.hidden:
            self.hidden -= 1

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def html_to_text(html):
    extractor = _TextExtractor()
    extractor.feed(html)
    extractor.close()
    lines = (re.sub(r"[ \t]+", " ", line).strip() for line in "".join(extractor.parts).split("\n"))
    return "\n".join(line for line in lines if line)


def document_text(resource):
    """The text of a document or report, when the resource carries it inline."""
    attachments = [
        as_dict(as_dict(content).get("attachment")) for content in as_list(resource.get("content"))
    ]
    attachments += [as_dict(form) for form in as_list(resource.get("presentedForm"))]
    for attachment in attachments:
        kind = as_text(attachment.get("contentType")).split(";")[0]
        if kind not in ("text/plain", "text/html") or not attachment.get("data"):
            continue
        try:
            text = base64.b64decode(attachment["data"], validate=True).decode("utf-8", "replace")
        except (binascii.Error, ValueError, TypeError):
            continue
        text = html_to_text(text) if kind == "text/html" else text
        return text.replace("\x00", "").strip()[:MAX_DOCUMENT_CHARACTERS]
    return as_text(resource.get("conclusion"))[:MAX_DOCUMENT_CHARACTERS]


def details(resource):
    """Label and value pairs that describe a record in plain words."""
    kind = resource.get("resourceType")
    rows = []

    def add(label, value):
        if value:
            rows.append((label, value))

    if kind == "Encounter":
        people = [
            display(as_dict(p).get("individual")) for p in as_list(resource.get("participant"))
        ]
        add("Clinician", ", ".join(filter(None, people)))
        add("Location", display(resource.get("serviceProvider")))
        reasons = [concept_text(reason) for reason in as_list(resource.get("reasonCode"))]
        add("Reason", ", ".join(tidy_title(reason) for reason in reasons if reason))
    elif kind == "MedicationRequest":
        dosage = as_dict(first(resource.get("dosageInstruction")))
        add("Instructions", as_text(dosage.get("text")))
        add("Prescribed by", display(resource.get("requester")))
        reason = concept_text(first(resource.get("reasonCode")))
        add("Reason", reason or display(first(resource.get("reasonReference"))))
    elif kind == "DocumentReference":
        add("Author", display(first(resource.get("author"))))
        add("Type", concept_text(resource.get("type")))
    elif kind == "Condition":
        add("Ended", parse_date(resource.get("abatementDateTime"))[1])
    elif kind == "AllergyIntolerance":
        reactions = [
            concept_text(manifestation)
            for reaction in as_list(resource.get("reaction"))
            for manifestation in as_list(as_dict(reaction).get("manifestation"))
        ]
        add("Reaction", ", ".join(filter(None, reactions)))
        add("Criticality", as_text(resource.get("criticality")))
    elif kind == "DiagnosticReport":
        add("Performed by", display(first(resource.get("performer"))))
    elif kind == "Appointment":
        people = [display(as_dict(p).get("actor")) for p in as_list(resource.get("participant"))]
        add("With", ", ".join(filter(None, people)))
    return rows
