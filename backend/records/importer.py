from dataclasses import asdict

from .fhir import parse_record, result_ids
from .models import Record


def save_records(connection, resources):
    """Replace a connection's records with these FHIR resources. Call it in a transaction."""
    parsed = {}
    in_a_report = set()
    for resource in resources:
        record = parse_record(resource)
        if record is None:
            continue
        parsed[record.resource_type, record.fhir_id] = record
        if record.resource_type == "DiagnosticReport":
            in_a_report.update(result_ids(record.raw))

    hidden = (Record.Category.VITAL, Record.Category.OTHER, Record.Category.APPOINTMENT)
    records = [
        Record(
            connection=connection,
            listed=record.category not in hidden and record.fhir_id not in in_a_report,
            **asdict(record),
        )
        for record in parsed.values()
    ]
    # Keep the id of a record that is still there, so links to it survive a sync.
    existing = {
        (kind, fhir_id): pk
        for kind, fhir_id, pk in connection.records.values_list("resource_type", "fhir_id", "id")
    }
    for record in records:
        if pk := existing.get((record.resource_type, record.fhir_id)):
            record.id = pk
    connection.records.all().delete()
    Record.objects.bulk_create(records, batch_size=500)
    return len(records)
