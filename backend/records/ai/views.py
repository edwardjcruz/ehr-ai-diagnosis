from django.conf import settings
from django.core.exceptions import ValidationError as InvalidId
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from ..access import HasPatient
from ..fhir import result_ids
from ..models import Record
from ..views import records_for
from .checks import mentions_emergency
from .service import EMERGENCY, AiUnavailable, answer

MAX_QUESTION_CHARACTERS = 500

UNAVAILABLE = {
    "off": "AI answers aren't set up on this copy of the demo.",
    "budget": "The demo has reached its AI budget for this month. Everything else still works.",
    "error": "The AI service didn't respond. Please try again.",
}


class AiThrottle(AnonRateThrottle):
    scope = "ai"


def respond(request, kind, records, question=""):
    try:
        if not settings.AI_ENABLED:
            raise AiUnavailable("off")
        result = answer(kind, records, question, reuse=request.patient.demo_key is not None)
    except AiUnavailable as error:
        # Emergency guidance must not depend on the AI service.
        notices = []
        if mentions_emergency(question):
            notices.append({"kind": "emergency", "text": EMERGENCY})
        return Response(
            {"detail": UNAVAILABLE[error.reason], "notices": notices},
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )
    for statement in result["statements"]:
        statement["sources"] = [
            {"id": record.id, "title": record.title, "date": record.date_text}
            for record in statement["sources"]
        ]
    return Response(result)


def lab_records(patient, record_id):
    """One panel with the history of its tests, or every lab result."""
    records = records_for(patient)
    labs = records.filter(resource_type="Observation", category=Record.Category.LAB)
    if not record_id:
        return labs
    report = get_object_or_404(records, id=record_id, resource_type="DiagnosticReport")
    results = labs.filter(connection=report.connection, fhir_id__in=result_ids(report.raw))
    codes = set(results.values_list("code", flat=True))
    return labs.filter(code__in=codes, date__lte=report.date) if report.date else results


def body(request):
    return request.data if isinstance(request.data, dict) else {}


@api_view(["POST"])
@permission_classes([HasPatient])
@throttle_classes([AiThrottle])
def lab_summary(request):
    record_id = body(request).get("record")
    try:
        labs = lab_records(request.patient, record_id)
    except InvalidId as error:
        raise ValidationError({"detail": "Unknown record."}) from error
    return respond(request, "labs", labs)


@api_view(["POST"])
@permission_classes([HasPatient])
@throttle_classes([AiThrottle])
def visit_questions(request):
    return respond(request, "visit", records_for(request.patient))


@api_view(["POST"])
@permission_classes([HasPatient])
@throttle_classes([AiThrottle])
def ask(request):
    question = body(request).get("question")
    if not isinstance(question, str) or not question.strip():
        raise ValidationError({"detail": "Type a question first."})
    if len(question) > MAX_QUESTION_CHARACTERS:
        raise ValidationError(
            {"detail": f"Keep the question under {MAX_QUESTION_CHARACTERS} characters."}
        )
    return respond(request, "question", records_for(request.patient), question.strip())
