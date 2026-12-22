import logging

from django.conf import settings
from django.http import HttpResponseRedirect
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from . import presenters, smart
from .access import HasPatient, get_or_create_visitor, get_visitor
from .demo import DEFAULT_DEMO_KEY
from .models import Connection, Patient

logger = logging.getLogger(__name__)

LAUNCH_KEY = "smart_launch"


class ConnectThrottle(AnonRateThrottle):
    scope = "connect"


class ProviderUnavailable(APIException):
    status_code = status.HTTP_502_BAD_GATEWAY
    default_detail = "The sandbox did not respond as expected. Please try again."


class ReconnectNeeded(APIException):
    status_code = status.HTTP_409_CONFLICT
    default_detail = "Access to the sandbox has ended. Connect again to update these records."


@api_view(["GET"])
def provider_list(request):
    return Response(
        [
            {
                "key": provider.key,
                "name": provider.name,
                "description": provider.description,
                "available": provider.is_available,
            }
            for provider in smart.providers()
        ]
    )


@api_view(["POST"])
@throttle_classes([ConnectThrottle])
def authorize(request):
    key = request.data.get("provider") if isinstance(request.data, dict) else None
    provider = smart.get_provider(key)
    if provider is None:
        raise ValidationError({"detail": "That provider is not available."})
    try:
        url, launch = smart.start_launch(provider)
    except smart.SmartError as error:
        logger.warning("SMART launch failed: %s", error)
        raise ProviderUnavailable from error
    get_or_create_visitor(request)
    request.session[LAUNCH_KEY] = launch
    return Response({"url": url})


def back_to_app(result):
    return HttpResponseRedirect(f"{settings.PUBLIC_URL}/?connection={result}#connections")


@api_view(["GET"])
@throttle_classes([ConnectThrottle])
def callback(request):
    """The provider sends the browser here after the visitor approves or declines."""
    # Take the launch out first, so that a callback works only once.
    launch = request.session.pop(LAUNCH_KEY, None)
    visitor = get_visitor(request)
    if visitor is None or not smart.launch_matches(launch, request.query_params.get("state")):
        return back_to_app("expired")
    if error := request.query_params.get("error"):
        if error == "access_denied":
            return back_to_app("declined")
        logger.warning("The SMART provider returned an error: %.100r", error)
        return back_to_app("failed")
    code = request.query_params.get("code")
    if not code:
        return back_to_app("failed")
    try:
        smart.finish_launch(visitor, launch, code)
    except smart.SmartError as error:
        logger.warning("SMART callback failed: %s", error)
        return back_to_app("failed")
    return back_to_app("connected")


def own_connection(request, connection_id):
    """A connection this visitor made. Shared demo connections give a 404."""
    return get_object_or_404(
        Connection.objects.select_related("smart_grant", "patient"),
        id=connection_id,
        patient=request.patient,
        patient__owner=request.visitor,
        smart_grant__isnull=False,
    )


@api_view(["POST"])
@permission_classes([HasPatient])
@throttle_classes([ConnectThrottle])
def sync(request, connection_id):
    connection = own_connection(request, connection_id)
    try:
        smart.sync(connection)
    except smart.AccessExpired as error:
        raise ReconnectNeeded from error
    except smart.SmartError as error:
        logger.warning("SMART sync failed: %s", error)
        raise ProviderUnavailable from error
    return Response(presenters.connection_json(connection))


@api_view(["DELETE"])
@permission_classes([HasPatient])
def disconnect(request, connection_id):
    """Delete the tokens and every imported record, then return to the demo patient."""
    connection = own_connection(request, connection_id)
    smart.revoke(connection)
    connection.patient.delete()
    request.visitor.active_patient = Patient.objects.filter(demo_key=DEFAULT_DEMO_KEY).first()
    request.visitor.save(update_fields=["active_patient"])
    return Response(status=status.HTTP_204_NO_CONTENT)
