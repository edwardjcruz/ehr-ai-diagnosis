"""Shapes records for the API."""

from .fhir import blood_pressure, details, document_text, format_number, result_ids
from .models import Record

Category = Record.Category
ABNORMAL_FLAGS = (Record.Flag.HIGH, Record.Flag.LOW, Record.Flag.ABNORMAL)


def patient_json(patient):
    if patient is None:
        return None
    return {
        "given_name": patient.given_name,
        "full_name": patient.full_name,
        "birth_date": patient.birth_date,
        "demo_key": patient.demo_key,
    }


def connection_json(connection):
    return {
        "id": connection.id,
        "name": connection.name,
        "specialty": connection.specialty,
        "connected_at": connection.connected_at,
        "last_synced_at": connection.last_synced_at,
        "is_demo": connection.patient.demo_key is not None,
    }


def range_text(record):
    low, high = record.range_low, record.range_high
    if low is not None and high is not None:
        return f"{format_number(low)} to {format_number(high)}"
    if high is not None:
        return f"{format_number(high)} or below"
    if low is not None:
        return f"{format_number(low)} or above"
    return ""


def record_json(record):
    return {
        "id": record.id,
        "type": record.resource_type,
        "category": record.category,
        "title": record.title,
        "date": record.date_text,
        "status": record.status,
        "source": record.connection.name,
        "value_text": record.value_text,
        "unit": record.unit,
        "range_text": range_text(record),
        "flag": record.flag,
    }


def record_detail_json(record, patient_records):
    results = []
    if record.resource_type == "DiagnosticReport":
        order = {fhir_id: position for position, fhir_id in enumerate(result_ids(record.raw))}
        found = patient_records.filter(
            connection=record.connection, resource_type="Observation", fhir_id__in=order
        )
        results = sorted(found, key=lambda result: order[result.fhir_id])
    return {
        **record_json(record),
        "details": [{"label": label, "value": value} for label, value in details(record.raw)],
        "text": document_text(record.raw),
        "results": [record_json(result) for result in results],
        "trend": trend_json(record, patient_records),
        "fhir": record.raw,
    }


def trend_json(record, patient_records):
    """Every result of the same test in the same unit, oldest first."""
    if record.resource_type != "Observation" or record.value is None or not record.code:
        return None
    history = patient_records.filter(
        resource_type="Observation",
        code=record.code,
        unit=record.unit,
        value__isnull=False,
        date__isnull=False,
    ).order_by("date", "id")
    points = []
    with_range = record if range_text(record) else None
    for item in history:
        pressure = blood_pressure(item.raw)
        points.append(
            {
                "id": item.id,
                "date": item.date,
                "value": item.value,
                "value_text": item.value_text,
                "diastolic": pressure[1] if pressure else None,
                "flag": item.flag,
                "range_text": range_text(item),
            }
        )
        if with_range is None and range_text(item):
            with_range = item
    return {
        "unit": record.unit,
        "points": points,
        "range_low": with_range.range_low if with_range else None,
        "range_high": with_range.range_high if with_range else None,
        "range_text": range_text(with_range) if with_range else "",
    }


def latest_results(patient_records):
    """The newest lab result for each test."""
    results = patient_records.filter(
        resource_type="Observation", category=Category.LAB, date__isnull=False
    ).exclude(code="", value_text="")
    latest = {}
    for result in results.order_by("-date", "title"):
        latest.setdefault(result.code or result.title, result)
    return list(latest.values())


def lab_review_json(patient_records):
    """Compares results with the ranges the lab sent. No AI is involved."""
    latest = latest_results(patient_records)
    return {
        "checked": sum(1 for result in latest if result.flag),
        "without_range": sum(1 for result in latest if not result.flag),
        "outside_range": [
            record_json(result) for result in latest if result.flag in ABNORMAL_FLAGS
        ],
    }


def vital_json(patient_records, code):
    """The latest readings of one vital sign, or None."""
    readings = list(
        patient_records.filter(
            category=Category.VITAL, code=code, value__isnull=False, date__isnull=False
        ).order_by("-date", "id")[:8]
    )
    if not readings:
        return None
    latest = readings[0]
    return {
        "id": latest.id,
        "value_text": latest.value_text,
        "unit": latest.unit,
        "date": latest.date_text,
        "change": round(latest.value - readings[1].value, 1) if len(readings) > 1 else None,
        "history": [reading.value for reading in reversed(readings)],
    }


def next_appointment_json(patient_records, today):
    appointment = (
        patient_records.filter(
            category=Category.APPOINTMENT, date__gte=today, status__in=["booked", "pending"]
        )
        .order_by("date", "id")
        .first()
    )
    if appointment is None:
        return None
    return {
        "id": appointment.id,
        "title": appointment.title,
        "date": appointment.date_text,
        "start": appointment.raw.get("start"),
    }
