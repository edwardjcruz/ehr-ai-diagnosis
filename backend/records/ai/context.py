"""Writes a patient's records as short numbered lines for the model."""

from dataclasses import dataclass, field

from ..fhir import details, document_text, result_ids
from ..models import Record
from ..presenters import range_text

Category = Record.Category
MAX_CHARACTERS = 60_000
MAX_DOCUMENT_CHARACTERS = 4_000

LABELS = {
    Category.LAB: "Lab result",
    Category.VISIT: "Visit",
    Category.MEDICATION: "Medication",
    Category.DOCUMENT: "Document",
    Category.VITAL: "Vital sign",
    Category.CONDITION: "Condition",
    Category.ALLERGY: "Allergy",
    Category.IMMUNIZATION: "Immunization",
    Category.APPOINTMENT: "Appointment",
    Category.OTHER: "Observation",
}
# These lists are short and matter to most questions, so they are never cut first.
KEEP_FIRST = (Category.CONDITION, Category.ALLERGY, Category.MEDICATION, Category.APPOINTMENT)


@dataclass
class Context:
    text: str
    # Reference such as "R3" to the record it stands for.
    sources: dict = field(default_factory=dict)
    lines: dict = field(default_factory=dict)
    total: int = 0


def without_tags(text):
    """Stop text from closing the tag around it and posing as the app."""
    return text.replace("<", "‹").replace(">", "›")


def describe(record):
    parts = [record.date_text or "no date", LABELS[record.category], record.title]
    if record.status:
        parts.append(f"status: {record.status}")
    if record.value_text:
        parts.append(f"result: {record.value_text} {record.unit}".strip())
    if limits := range_text(record):
        parts.append(f"reference range: {limits} {record.unit}".strip())
    if record.flag:
        flag = "within range" if record.flag == "normal" else f"flagged {record.flag}"
        parts.append(flag)
    parts += [f"{label.lower()}: {value}" for label, value in details(record.raw)]
    parts.append(f"from: {record.connection.name}")
    if text := document_text(record.raw)[:MAX_DOCUMENT_CHARACTERS]:
        parts.append(f"text: {' '.join(text.split())}")
    return without_tags(" | ".join(parts))


def build_context(records):
    """Number the records, newest first, up to the size limit."""
    records = list(records)
    has_results = {
        r.id for r in records if r.resource_type == "DiagnosticReport" and result_ids(r.raw)
    }
    # A panel only repeats its results, and claims should point at the result itself.
    useful = [r for r in records if r.id not in has_results]
    useful.sort(key=lambda r: r.category not in KEEP_FIRST)

    context = Context(text="", total=len(useful))
    size = 0
    for record in useful:
        line = describe(record)
        size += len(line) + 10
        if size > MAX_CHARACTERS:
            break
        reference = f"R{len(context.sources) + 1}"
        context.sources[reference] = record
        context.lines[reference] = line
    context.text = "\n".join(f"[{key}] {line}" for key, line in context.lines.items())
    return context
