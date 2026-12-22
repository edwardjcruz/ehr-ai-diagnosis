"""Loads the bundled synthetic patients."""

import json
import re
from datetime import date, timedelta
from pathlib import Path

from django.db import transaction
from django.utils import timezone

from .fhir import parse_patient
from .importer import save_records
from .models import Connection, Patient

DEMO_DIR = Path(__file__).resolve().parent.parent / "demo_data"
DEFAULT_DEMO_KEY = "maya-patel"

_DATE = re.compile(r"(\d{4}-\d{2}-\d{2})(T.*)?")


def shift_dates(value, days):
    """Move every full date in a FHIR resource by a number of days."""
    if isinstance(value, dict):
        return {key: shift_dates(item, days) for key, item in value.items()}
    if isinstance(value, list):
        return [shift_dates(item, days) for item in value]
    if isinstance(value, str) and (match := _DATE.fullmatch(value)):
        moved = date.fromisoformat(match[1]) + timedelta(days=days)
        return moved.isoformat() + (match[2] or "")
    return value


@transaction.atomic
def load_demo_patient(data, today=None):
    """Create or refresh one demo patient, with dates moved so its "anchor" day is today."""
    today = today or timezone.now().date()
    data = shift_dates(data, (today - date.fromisoformat(data["anchor"])).days)
    parsed = parse_patient(data["patient"])
    patient, _ = Patient.objects.update_or_create(
        demo_key=data["key"],
        defaults={
            "given_name": parsed.given_name,
            "family_name": parsed.family_name,
            "birth_date": parsed.birth_date,
            "gender": parsed.gender,
        },
    )
    now = timezone.now()
    names = []
    for position, source in enumerate(data["connections"]):
        connection, _ = Connection.objects.update_or_create(
            patient=patient,
            name=source["name"],
            defaults={
                "specialty": source["specialty"],
                # Keeps the order of the file.
                "connected_at": now + timedelta(microseconds=position),
                "last_synced_at": now,
            },
        )
        save_records(connection, source["resources"])
        names.append(source["name"])
    patient.connections.exclude(name__in=names).delete()
    return patient


def load_all_demo_patients():
    return [
        load_demo_patient(json.loads(path.read_text())) for path in sorted(DEMO_DIR.glob("*.json"))
    ]
