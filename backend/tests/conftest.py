import pytest
from django.test import Client

from records.demo import load_all_demo_patients


@pytest.fixture
def demo_patients(db):
    load_all_demo_patients()


@pytest.fixture
def maya(demo_patients):
    """A browser that has opened Maya's demo record."""
    client = Client()
    assert client.post("/api/session/", {}, content_type="application/json").status_code == 201
    return client
