"""Decides which patient a request may read.

There are no accounts. Each browser gets an anonymous visitor, held in a server-side session.
Every records query starts from `request.patient`, which HasPatient sets here.
"""

from datetime import timedelta

from django.conf import settings
from django.utils import timezone
from rest_framework.permissions import BasePermission

from .models import Visitor

SESSION_KEY = "visitor_id"


def get_visitor(request):
    visitor_id = request.session.get(SESSION_KEY)
    if not visitor_id:
        return None
    return Visitor.objects.select_related("active_patient").filter(id=visitor_id).first()


def get_or_create_visitor(request):
    visitor = get_visitor(request)
    if visitor is None:
        delete_expired_visitors()
        visitor = Visitor.objects.create()
        request.session.cycle_key()
        request.session[SESSION_KEY] = str(visitor.id)
    return visitor


def delete_expired_visitors():
    """Remove visitors whose session has ended, with any records and tokens they imported."""
    oldest = timezone.now() - timedelta(seconds=settings.SESSION_COOKIE_AGE)
    Visitor.objects.filter(created_at__lt=oldest).delete()


def readable_patient(visitor):
    """The visitor's active patient, if it is a shared demo patient or their own import."""
    patient = visitor.active_patient if visitor else None
    if patient and patient.owner_id in (None, visitor.id):
        return patient
    return None


class HasPatient(BasePermission):
    message = "Start the demo or connect a sandbox EHR first."

    def has_permission(self, request, view):
        request.visitor = get_visitor(request)
        request.patient = readable_patient(request.visitor)
        return request.patient is not None
