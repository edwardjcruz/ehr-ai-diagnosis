import base64
import hashlib
import json
import os
import subprocess
import sys
from datetime import timedelta
from urllib.parse import parse_qs, urlsplit

import httpx2
import pytest
from django.conf import settings
from django.db import connection as db_connection
from django.test import Client
from django.utils import timezone

from records import smart
from records.crypto import decrypt
from records.models import Patient, Record, SmartGrant

BASE = settings.SMART_PROVIDERS["smart-health-it"]["base_url"]
AUTH = "https://launch.smarthealthit.org/v/r4/auth"


def condition(fhir_id, patient="p1"):
    return {
        "resourceType": "Condition",
        "id": fhir_id,
        "code": {"text": f"Condition {fhir_id}"},
        "subject": {"reference": f"Patient/{patient}"},
    }


class Sandbox:
    """A stand-in for the provider. Tests change its answers and read its requests."""

    def __init__(self):
        self.requests = []
        self.config = {
            "authorization_endpoint": f"{AUTH}/authorize",
            "token_endpoint": f"{AUTH}/token",
            "code_challenge_methods_supported": ["S256"],
            "capabilities": ["permission-v2"],
        }
        self.token = {
            "access_token": "access-secret",
            "refresh_token": "refresh-secret",
            "expires_in": 3600,
            "patient": "p1",
        }
        self.token_status = 200
        self.pages = {"Condition": [[condition("c1")]]}

    def __call__(self, request):
        self.requests.append(request)
        path = request.url.path
        if path.endswith("smart-configuration"):
            return httpx2.Response(200, json=self.config)
        if path.endswith("/auth/token"):
            return httpx2.Response(self.token_status, json=self.token)
        if path.endswith("/auth/revoke"):
            return httpx2.Response(200)
        if request.headers["Authorization"] != f"Bearer {self.token['access_token']}":
            return httpx2.Response(401)
        if path.endswith("/Patient/p1"):
            name = [{"given": ["Sam"], "family": "Sandbox"}]
            return httpx2.Response(200, json={"resourceType": "Patient", "id": "p1", "name": name})
        kind = path.rsplit("/", 1)[-1]
        if kind == "Appointment":
            return httpx2.Response(403)
        pages = self.pages.get(kind, [[]])
        number = int(request.url.params.get("page", 0))
        bundle = {"resourceType": "Bundle", "entry": [{"resource": r} for r in pages[number]]}
        if number + 1 < len(pages):
            url = f"{BASE}/{kind}?page={number + 1}"
            bundle["link"] = [{"relation": "next", "url": url}]
        return httpx2.Response(200, json=bundle)

    def sent(self, ending):
        return [r for r in self.requests if r.url.path.endswith(ending)]


@pytest.fixture
def sandbox(monkeypatch):
    server = Sandbox()
    transport = httpx2.MockTransport(server)
    monkeypatch.setattr(
        smart, "http_client", lambda **options: httpx2.Client(transport=transport, **options)
    )
    return server


def start(client):
    response = client.post(
        "/api/connections/authorize/", {"provider": "smart-health-it"}, "application/json"
    )
    assert response.status_code == 200, response.content
    return {k: v[0] for k, v in parse_qs(urlsplit(response.json()["url"]).query).items()}


def come_back(client, **params):
    location = client.get("/api/connections/callback/", params)["Location"]
    return parse_qs(urlsplit(location).query)["connection"][0]


def connect(client):
    assert come_back(client, code="the-code", state=start(client)["state"]) == "connected"


def form(request):
    return {k: v[0] for k, v in parse_qs(request.content.decode()).items()}


def test_the_launch_asks_for_read_access_with_pkce(client, demo_patients, sandbox):
    query = start(client)

    assert query["response_type"] == "code"
    assert query["aud"] == BASE
    assert query["code_challenge_method"] == "S256"
    assert query["redirect_uri"] == "http://localhost:8000/api/connections/callback/"
    scopes = query["scope"].split()
    assert "launch/patient" in scopes
    assert all(s.endswith(".rs") for s in scopes if s.startswith("patient/"))

    come_back(client, code="the-code", state=query["state"])
    sent = form(sandbox.sent("/auth/token")[0])
    digest = hashlib.sha256(sent["code_verifier"].encode()).digest()
    assert base64.urlsafe_b64encode(digest).rstrip(b"=").decode() == query["code_challenge"]


def test_connecting_imports_the_patient(maya, sandbox):
    connect(maya)

    assert maya.get("/api/session/").json()["patient"]["full_name"] == "Sam Sandbox"
    records = maya.get("/api/records/").json()["results"]
    assert [r["title"] for r in records] == ["Condition c1"]
    assert maya.get("/api/connections/").json()[0]["is_demo"] is False


def test_tokens_are_encrypted_and_never_sent_to_the_browser(maya, sandbox):
    connect(maya)

    with db_connection.cursor() as cursor:
        cursor.execute("SELECT * FROM records_smartgrant")
        stored = str(cursor.fetchall())
    assert "secret" not in stored
    assert decrypt(SmartGrant.objects.get().access_token_encrypted) == "access-secret"
    for url in ("/api/session/", "/api/overview/", "/api/connections/", "/api/providers/"):
        assert b"secret" not in maya.get(url).content


@pytest.mark.parametrize("state", ["wrong", ""])
def test_a_wrong_state_is_refused(client, demo_patients, sandbox, state):
    start(client)

    assert come_back(client, code="the-code", state=state) == "expired"
    assert sandbox.sent("/auth/token") == []


def test_a_callback_works_once_and_only_in_the_same_browser(client, demo_patients, sandbox):
    state = start(client)["state"]

    assert come_back(Client(), code="the-code", state=state) == "expired"
    assert come_back(client, code="the-code", state=state) == "connected"
    assert come_back(client, code="the-code", state=state) == "expired"


def test_an_old_launch_is_refused(client, demo_patients, sandbox, monkeypatch):
    monkeypatch.setattr(smart, "LAUNCH_LIFETIME", timedelta(seconds=-1))

    assert come_back(client, code="the-code", state=start(client)["state"]) == "expired"


def test_a_provider_error_is_not_reported_as_declining(maya, sandbox):
    state = start(maya)["state"]

    assert come_back(maya, error="invalid_request", state=state) == "failed"


def test_declining_keeps_the_current_patient(maya, sandbox):
    state = start(maya)["state"]

    assert come_back(maya, error="access_denied", state=state) == "declined"
    assert maya.get("/api/session/").json()["patient"]["demo_key"] == "maya-patel"


@pytest.mark.parametrize(
    "change",
    [
        {"token_status": 400},
        {"token": {"access_token": "access-secret"}},
        {"token": {"access_token": "access-secret", "patient": "../Practitioner/1"}},
        {"token": {"patient": "p1"}},
    ],
)
def test_a_bad_token_response_imports_nothing(maya, sandbox, change):
    state = start(maya)["state"]
    vars(sandbox).update(change)

    assert come_back(maya, code="the-code", state=state) == "failed"
    assert not SmartGrant.objects.exists()


def test_providers_without_pkce_or_https_are_refused(client, demo_patients, sandbox):
    good = dict(sandbox.config)
    for change in (
        {"code_challenge_methods_supported": ["plain"]},
        {"token_endpoint": "http://launch.smarthealthit.org/token"},
    ):
        sandbox.config = good | change
        response = client.post(
            "/api/connections/authorize/", {"provider": "smart-health-it"}, "application/json"
        )
        assert response.status_code == 502


@pytest.mark.parametrize("provider", ["epic", "https://evil.example", None, 5])
def test_only_configured_providers_can_be_used(client, demo_patients, sandbox, provider):
    data = {"provider": provider}

    assert client.post("/api/connections/authorize/", data, "application/json").status_code == 400
    assert sandbox.requests == []


def test_reads_every_page_and_skips_other_patients(maya, sandbox):
    sandbox.pages["Condition"] = [[condition("c1"), condition("x", "p2")], [condition("c2")]]
    connect(maya)

    imported = Record.objects.filter(connection__patient__owner__isnull=False)
    assert set(imported.values_list("fhir_id", flat=True)) == {"c1", "c2"}


def test_does_not_follow_a_next_link_to_another_server():
    provider = smart.get_provider("smart-health-it")

    assert smart.same_server(f"{BASE}?page=2", provider)
    assert not smart.same_server("https://evil.example/v/r4/fhir", provider)
    assert not smart.same_server("http://launch.smarthealthit.org/v/r4/fhir", provider)


def sync(client):
    connection_id = client.get("/api/connections/").json()[0]["id"]
    return client.post(f"/api/connections/{connection_id}/sync/")


def test_sync_refreshes_an_expired_token(maya, sandbox):
    connect(maya)
    SmartGrant.objects.update(expires_at=timezone.now())
    sandbox.token = {"access_token": "newer-secret", "expires_in": 3600}
    sandbox.pages["Condition"] = [[condition("c1"), condition("c2")]]

    assert sync(maya).status_code == 200
    sent = form(sandbox.sent("/auth/token")[-1])
    assert (sent["grant_type"], sent["refresh_token"]) == ("refresh_token", "refresh-secret")
    assert maya.get("/api/records/").json()["count"] == 2
    # The server sent no new refresh token, so the old one is kept.
    assert decrypt(SmartGrant.objects.get().refresh_token_encrypted) == "refresh-secret"


def test_sync_asks_to_reconnect_when_access_has_ended(maya, sandbox):
    connect(maya)
    SmartGrant.objects.update(expires_at=timezone.now())
    sandbox.token_status = 400

    assert sync(maya).status_code == 409


def test_disconnecting_deletes_tokens_and_records(maya, sandbox):
    connect(maya)
    sandbox.config["revocation_endpoint"] = f"{AUTH}/revoke"
    connection_id = maya.get("/api/connections/").json()[0]["id"]

    assert maya.delete(f"/api/connections/{connection_id}/").status_code == 204
    assert form(sandbox.sent("/auth/revoke")[0])["token"] == "refresh-secret"
    assert not SmartGrant.objects.exists()
    assert not Patient.objects.filter(owner__isnull=False).exists()
    assert maya.get("/api/session/").json()["patient"]["demo_key"] == "maya-patel"


def test_demo_and_strangers_connections_cannot_be_changed(maya, sandbox):
    demo_id = maya.get("/api/connections/").json()[0]["id"]
    assert maya.delete(f"/api/connections/{demo_id}/").status_code == 404

    connect(maya)
    private_id = maya.get("/api/connections/").json()[0]["id"]
    stranger = Client()
    stranger.post("/api/session/", {}, "application/json")
    assert stranger.delete(f"/api/connections/{private_id}/").status_code == 404
    assert stranger.post(f"/api/connections/{private_id}/sync/").status_code == 404


def test_connecting_again_replaces_the_first_patient(maya, sandbox):
    connect(maya)
    connect(maya)

    assert Patient.objects.filter(owner__isnull=False).count() == 1


def test_json_is_the_only_accepted_body(client, demo_patients, sandbox):
    """A form on another site can't start a connection."""
    data = json.dumps({"provider": "smart-health-it"})

    response = client.post("/api/connections/authorize/", data, content_type="text/plain")
    assert response.status_code == 415


def test_a_key_in_standard_base64_works():
    """Render generates keys with + and /, which Fernet refuses."""
    code = "from records.crypto import decrypt, encrypt; print(decrypt(encrypt('secret')))"
    env = os.environ | {
        "DJANGO_SETTINGS_MODULE": "config.settings",
        "TOKEN_ENCRYPTION_KEYS": base64.b64encode(b"\xfb\xff" * 16).decode(),
    }
    result = subprocess.run(
        [sys.executable, "-c", f"import django; django.setup(); {code}"],
        env=env,
        cwd=settings.BASE_DIR,
        capture_output=True,
        text=True,
    )
    assert result.stdout.strip() == "secret", result.stderr
