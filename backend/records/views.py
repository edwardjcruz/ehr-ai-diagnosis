from django.conf import settings
from django.db import connection as db_connection
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response

from . import presenters
from .access import HasPatient, get_or_create_visitor, get_visitor, readable_patient
from .demo import DEFAULT_DEMO_KEY
from .models import Connection, Patient, Record

# LOINC codes. Systems record blood pressure under either panel code.
BLOOD_PRESSURE = "85354-9"
OLD_BLOOD_PRESSURE = "55284-4"
HEART_RATE = "8867-4"


def records_for(patient):
    return Record.objects.filter(connection__patient=patient).select_related("connection")


@api_view(["GET"])
def health(request):
    with db_connection.cursor() as cursor:
        cursor.execute("SELECT 1")
    return Response({"status": "ok"})


def session_json(patient):
    return {
        "patient": presenters.patient_json(patient),
        "demo_patients": [
            {"key": demo.demo_key, "name": demo.full_name}
            for demo in Patient.objects.filter(demo_key__isnull=False).order_by("given_name")
        ],
        "ai_enabled": settings.AI_ENABLED,
    }


@api_view(["GET", "POST", "DELETE"])
def session(request):
    """Read the current patient, open a demo patient, or leave."""
    if request.method == "GET":
        return Response(session_json(readable_patient(get_visitor(request))))

    if request.method == "DELETE":
        if visitor := get_visitor(request):
            visitor.delete()
        request.session.flush()
        return Response(status=status.HTTP_204_NO_CONTENT)

    key = request.data.get("patient", DEFAULT_DEMO_KEY) if isinstance(request.data, dict) else None
    patient = Patient.objects.filter(demo_key=key).first() if isinstance(key, str) else None
    if patient is None:
        raise ValidationError({"detail": "That demo patient is not available."})
    visitor = get_or_create_visitor(request)
    visitor.active_patient = patient
    visitor.save(update_fields=["active_patient"])
    return Response(session_json(patient), status=status.HTTP_201_CREATED)


@api_view(["GET"])
@permission_classes([HasPatient])
def overview(request):
    records = records_for(request.patient)
    recent = records.filter(listed=True, date__isnull=False)[:5]
    return Response(
        {
            "patient": presenters.patient_json(request.patient),
            "blood_pressure": presenters.vital_json(records, BLOOD_PRESSURE)
            or presenters.vital_json(records, OLD_BLOOD_PRESSURE),
            "heart_rate": presenters.vital_json(records, HEART_RATE),
            "next_appointment": presenters.next_appointment_json(records, timezone.now().date()),
            "lab_review": presenters.lab_review_json(records),
            "recent": [presenters.record_json(record) for record in recent],
            "connections": connections_json(request.patient),
        }
    )


class RecordPagination(PageNumberPagination):
    page_size = 20


@api_view(["GET"])
@permission_classes([HasPatient])
def record_list(request):
    records = records_for(request.patient).filter(listed=True)
    if category := request.query_params.get("category"):
        if category not in Record.Category.values:
            raise ValidationError({"detail": "Unknown category."})
        records = records.filter(category=category)
    paginator = RecordPagination()
    page = paginator.paginate_queryset(records, request)
    return paginator.get_paginated_response([presenters.record_json(record) for record in page])


@api_view(["GET"])
@permission_classes([HasPatient])
def record_detail(request, record_id):
    records = records_for(request.patient)
    # Another patient's record gives the same 404 as one that doesn't exist.
    record = get_object_or_404(records, id=record_id)
    return Response(presenters.record_detail_json(record, records))


def connections_json(patient):
    connections = Connection.objects.filter(patient=patient).select_related("patient")
    return [presenters.connection_json(item) for item in connections.order_by("connected_at", "id")]


@api_view(["GET"])
@permission_classes([HasPatient])
def connection_list(request):
    return Response(connections_json(request.patient))
