"""SMART App Launch 2.2, standalone launch, with PKCE.

Tokens never leave the server. Every provider is defined in settings, so a visitor can't
point the server at another address.
"""

import base64
import hashlib
import re
import secrets
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import timedelta
from urllib.parse import urlencode, urlsplit

import httpx2
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from .crypto import decrypt, encrypt
from .fhir import as_dict, as_list, as_text, parse_patient
from .importer import save_records
from .models import Connection, Patient, SmartGrant

RESOURCE_TYPES = [
    "Patient",
    "Encounter",
    "Observation",
    "DiagnosticReport",
    "MedicationRequest",
    "DocumentReference",
    "Condition",
    "AllergyIntolerance",
    "Immunization",
    "Appointment",
]
SEARCHES = [
    ("Observation", {"category": "laboratory"}),
    ("Observation", {"category": "vital-signs"}),
    *((kind, {}) for kind in RESOURCE_TYPES if kind not in ("Patient", "Observation")),
]
PAGE_SIZE = 100
MAX_PAGES = 5
LAUNCH_LIFETIME = timedelta(minutes=10)
TOKEN_MARGIN = timedelta(seconds=30)
FHIR_ID = re.compile(r"[A-Za-z0-9\-.]{1,64}")


class SmartError(Exception):
    """The provider could not be used. The message is for logs, not for visitors."""


class AccessExpired(SmartError):
    """The visitor has to connect again."""


@dataclass(frozen=True)
class Provider:
    key: str
    name: str
    description: str
    base_url: str
    client_id: str
    client_secret: str = ""

    @property
    def is_available(self):
        return bool(self.base_url and self.client_id)


def providers():
    return [Provider(key=key, **options) for key, options in settings.SMART_PROVIDERS.items()]


def get_provider(key):
    provider = next((item for item in providers() if item.key == key), None)
    return provider if provider and provider.is_available else None


def http_client(**options):
    return httpx2.Client(timeout=15, follow_redirects=False, **options)


def redirect_uri():
    return f"{settings.PUBLIC_URL}/api/connections/callback/"


def get_json(client, url, **options):
    try:
        response = client.get(url, **options)
        response.raise_for_status()
        return as_dict(response.json())
    except (httpx2.HTTPError, ValueError) as error:
        raise SmartError(f"GET {urlsplit(url).path} failed: {type(error).__name__}") from error


def discover(client, provider):
    """Read the provider's SMART configuration and check what this app relies on."""
    config = get_json(
        client,
        f"{provider.base_url}/.well-known/smart-configuration",
        headers={"Accept": "application/json"},
    )
    for name in ("authorization_endpoint", "token_endpoint"):
        if urlsplit(as_text(config.get(name))).scheme != "https":
            raise SmartError(f"{name} is missing or not HTTPS")
    if "S256" not in as_list(config.get("code_challenge_methods_supported")):
        raise SmartError("The provider does not support PKCE with S256")
    return config


def scopes(config):
    # SMART 2 writes read and search as ".rs". SMART 1 writes them as ".read".
    suffix = "rs" if "permission-v2" in as_list(config.get("capabilities")) else "read"
    return " ".join(
        [
            "launch/patient",
            "offline_access",
            *(f"patient/{kind}.{suffix}" for kind in RESOURCE_TYPES),
        ]
    )


def start_launch(provider):
    """Return the URL to send the browser to, and what to remember until it comes back."""
    with http_client() as client:
        config = discover(client, provider)
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
    query = urlencode(
        {
            "response_type": "code",
            "client_id": provider.client_id,
            "redirect_uri": redirect_uri(),
            "scope": scopes(config),
            "state": state,
            "aud": provider.base_url,
            "code_challenge": challenge.rstrip(b"=").decode(),
            "code_challenge_method": "S256",
        }
    )
    launch = {
        "provider": provider.key,
        "state": state,
        "verifier": verifier,
        "token_endpoint": config["token_endpoint"],
        "expires": (timezone.now() + LAUNCH_LIFETIME).timestamp(),
    }
    separator = "&" if "?" in config["authorization_endpoint"] else "?"
    return config["authorization_endpoint"] + separator + query, launch


def launch_matches(launch, state):
    return bool(
        launch
        and state
        and secrets.compare_digest(launch["state"].encode(), state.encode())
        and launch["expires"] > timezone.now().timestamp()
    )


def request_token(client, provider, token_endpoint, data):
    auth = None
    if provider.client_secret:
        auth = (provider.client_id, provider.client_secret)
    else:
        data = data | {"client_id": provider.client_id}
    try:
        response = client.post(
            token_endpoint, data=data, auth=auth, headers={"Accept": "application/json"}
        )
        if response.status_code in (400, 401):
            raise AccessExpired("The provider refused the code or refresh token")
        response.raise_for_status()
        token = as_dict(response.json())
    except (httpx2.HTTPError, ValueError) as error:
        raise SmartError(f"Token request failed: {type(error).__name__}") from error
    if not as_text(token.get("access_token")):
        raise SmartError("The token response has no access token")
    return token


def expiry(token):
    seconds = token.get("expires_in")
    if isinstance(seconds, bool) or not isinstance(seconds, int | float) or seconds <= 0:
        seconds = 300
    return timezone.now() + timedelta(seconds=min(seconds, 86400))


def same_server(url, provider):
    target, base = urlsplit(url), urlsplit(provider.base_url)
    return (target.scheme, target.netloc) == (base.scheme, base.netloc)


def belongs_to(resource, patient_id):
    """Servers should return only this patient's records. Check it anyway."""
    if resource.get("resourceType") == "Appointment":
        actors = [
            as_dict(as_dict(p).get("actor")).get("reference")
            for p in as_list(resource.get("participant"))
        ]
        return any(as_text(actor).endswith(f"Patient/{patient_id}") for actor in actors)
    owner = as_dict(resource.get("subject") or resource.get("patient"))
    return as_text(owner.get("reference")).endswith(f"Patient/{patient_id}")


def search(client, provider, patient_id, kind, extra):
    """Read one resource type, following pages on the same server only."""
    url = f"{provider.base_url}/{kind}"
    params = {"patient": patient_id, "_count": PAGE_SIZE, **extra}
    found = []
    for _ in range(MAX_PAGES):
        bundle = get_json(client, url, params=params)
        for entry in as_list(bundle.get("entry")):
            resource = as_dict(as_dict(entry).get("resource"))
            if resource.get("resourceType") == kind and belongs_to(resource, patient_id):
                found.append(resource)
        links = [as_dict(link) for link in as_list(bundle.get("link"))]
        url = next((as_text(k.get("url")) for k in links if k.get("relation") == "next"), "")
        params = None
        if not url or not same_server(url, provider):
            break
    return found


def fetch_records(provider, patient_id, access_token):
    """Return (patient, resources). A type the server refuses is left out."""
    headers = {"Authorization": f"Bearer {access_token}", "Accept": "application/fhir+json"}
    with http_client(headers=headers) as client:
        patient = get_json(client, f"{provider.base_url}/Patient/{patient_id}")
        if patient.get("resourceType") != "Patient":
            raise SmartError("The provider did not return a patient")

        def run(item):
            try:
                return search(client, provider, patient_id, *item)
            except SmartError:
                return None

        with ThreadPoolExecutor(max_workers=5) as pool:
            batches = list(pool.map(run, SEARCHES))
    if all(batch is None for batch in batches):
        raise SmartError("The provider refused every record type")
    return patient, [resource for batch in batches if batch for resource in batch]


def store_token(grant, token):
    grant.access_token_encrypted = encrypt(token["access_token"])
    # A server may keep the old refresh token by not sending a new one.
    if refresh := as_text(token.get("refresh_token")):
        grant.refresh_token_encrypted = encrypt(refresh)
    grant.expires_at = expiry(token)


def finish_launch(visitor, launch, code):
    """Exchange the code, import the records and make that patient the active one."""
    provider = get_provider(launch["provider"])
    if provider is None:
        raise SmartError("The provider is no longer available")
    with http_client() as client:
        token = request_token(
            client,
            provider,
            launch["token_endpoint"],
            {
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": redirect_uri(),
                "code_verifier": launch["verifier"],
            },
        )
    patient_id = as_text(token.get("patient"))
    if not FHIR_ID.fullmatch(patient_id):
        raise SmartError("The token response has no usable patient id")
    raw_patient, resources = fetch_records(provider, patient_id, token["access_token"])
    person = parse_patient(raw_patient)

    with transaction.atomic():
        # One sandbox patient at a time: two people's records must never mix.
        visitor.patients.all().delete()
        patient = Patient.objects.create(
            owner=visitor,
            given_name=person.given_name,
            family_name=person.family_name,
            birth_date=person.birth_date,
            gender=person.gender,
        )
        now = timezone.now()
        connection = Connection.objects.create(
            patient=patient,
            name=provider.name,
            specialty="Sandbox EHR",
            connected_at=now,
            last_synced_at=now,
        )
        grant = SmartGrant(connection=connection, provider=provider.key, fhir_patient_id=patient_id)
        store_token(grant, token)
        grant.save()
        save_records(connection, resources)
        visitor.active_patient = patient
        visitor.save(update_fields=["active_patient"])
    return connection


def sync(connection):
    """Fetch the records again, refreshing the access token when it has expired."""
    grant = connection.smart_grant
    provider = get_provider(grant.provider)
    if provider is None:
        raise SmartError("The provider is no longer available")
    if grant.expires_at <= timezone.now() + TOKEN_MARGIN:
        refresh_token = decrypt(grant.refresh_token_encrypted)
        if not refresh_token:
            raise AccessExpired("No refresh token")
        with http_client() as client:
            token = request_token(
                client,
                provider,
                discover(client, provider)["token_endpoint"],
                {"grant_type": "refresh_token", "refresh_token": refresh_token},
            )
        store_token(grant, token)
        grant.save()
    _, resources = fetch_records(
        provider, grant.fhir_patient_id, decrypt(grant.access_token_encrypted)
    )
    with transaction.atomic():
        save_records(connection, resources)
        connection.last_synced_at = timezone.now()
        connection.save(update_fields=["last_synced_at"])


def revoke(connection):
    """Ask the provider to end the grant. Our copy is deleted whether or not this works."""
    grant = connection.smart_grant
    provider = get_provider(grant.provider)
    if provider is None:
        return
    try:
        with http_client() as client:
            endpoint = as_text(discover(client, provider).get("revocation_endpoint"))
            if urlsplit(endpoint).scheme != "https":
                return
            token = grant.refresh_token_encrypted or grant.access_token_encrypted
            data = {"token": decrypt(token), "client_id": provider.client_id}
            auth = None
            if provider.client_secret:
                auth = (provider.client_id, provider.client_secret)
            client.post(endpoint, data=data, auth=auth)
    except (SmartError, httpx2.HTTPError):
        return
