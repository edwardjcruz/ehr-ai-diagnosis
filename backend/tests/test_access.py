"""Each visitor reads only the patient they opened or connected."""

from datetime import timedelta

import pytest
from django.test import Client
from django.utils import timezone

from records.importer import save_records
from records.models import Connection, Patient, Record, Visitor

PRIVATE_URLS = ["/api/overview/", "/api/records/", "/api/connections/"]


def open_patient(client, key):
    return client.post("/api/session/", {"patient": key}, content_type="application/json")


def import_patient(client, family_name="Imported"):
    """Give this browser's visitor a patient of their own."""
    visitor = Visitor.objects.get(id=client.session["visitor_id"])
    patient = Patient.objects.create(owner=visitor, given_name="Test", family_name=family_name)
    now = timezone.now()
    connection = Connection.objects.create(
        patient=patient, name="Sandbox", connected_at=now, last_synced_at=now
    )
    save_records(connection, [{"resourceType": "Condition", "id": "c", "code": {"text": "Asthma"}}])
    visitor.active_patient = patient
    visitor.save()
    return patient


@pytest.mark.parametrize("url", PRIVATE_URLS)
def test_nothing_is_readable_without_a_session(client, demo_patients, url):
    assert client.get(url).status_code == 403


def test_a_record_is_not_readable_without_a_session(client, demo_patients):
    record = Record.objects.first()

    assert client.get(f"/api/records/{record.id}/").status_code == 403


def test_a_visitor_reads_their_own_patient(maya):
    record = Record.objects.filter(connection__patient__demo_key="maya-patel").first()

    assert maya.get(f"/api/records/{record.id}/").status_code == 200


def test_another_patients_record_looks_missing(maya):
    other = Record.objects.filter(connection__patient__demo_key="jenee-turcotte").first()

    assert maya.get(f"/api/records/{other.id}/").status_code == 404


def test_visitors_cannot_read_each_others_imports(maya):
    import_patient(maya)
    private = maya.get("/api/records/").json()["results"]
    assert [item["title"] for item in private] == ["Asthma"]

    stranger = Client()
    open_patient(stranger, "maya-patel")
    titles = [item["title"] for item in stranger.get("/api/records/").json()["results"]]
    assert "Asthma" not in titles
    assert stranger.get(f"/api/records/{private[0]['id']}/").status_code == 404


def test_pointing_at_a_strangers_patient_gives_nothing(maya):
    """Even if active_patient were set wrongly, the owner check still applies."""
    patient = import_patient(maya)
    stranger = Client()
    open_patient(stranger, "maya-patel")
    Visitor.objects.filter(id=stranger.session["visitor_id"]).update(active_patient=patient)

    assert stranger.get("/api/overview/").status_code == 403


@pytest.mark.parametrize("key", ["nobody", None, 5, ["maya-patel"]])
def test_only_demo_patients_can_be_opened_by_name(client, demo_patients, key):
    assert open_patient(client, key).status_code == 400


def test_leaving_deletes_what_the_visitor_imported(maya):
    patient = import_patient(maya)

    assert maya.delete("/api/session/").status_code == 204
    assert not Patient.objects.filter(id=patient.id).exists()
    assert maya.get("/api/overview/").status_code == 403
    assert Patient.objects.filter(demo_key="maya-patel").exists()


def test_expired_visitors_are_deleted_when_someone_new_arrives(maya):
    patient = import_patient(maya)
    Visitor.objects.update(created_at=timezone.now() - timedelta(days=2))

    open_patient(Client(), "maya-patel")

    assert not Patient.objects.filter(id=patient.id).exists()
