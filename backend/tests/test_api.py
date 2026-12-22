from records.models import Record


def find(client, title, **params):
    results = client.get("/api/records/", params).json()["results"]
    return next(item for item in results if item["title"] == title)


def test_overview(maya):
    data = maya.get("/api/overview/").json()

    assert data["patient"]["given_name"] == "Maya"
    assert data["blood_pressure"]["value_text"] == "118/76"
    assert data["blood_pressure"]["change"] == -5
    assert data["heart_rate"]["value_text"] == "72"
    assert data["next_appointment"]["title"] == "Follow-up visit"
    assert {item["title"] for item in data["lab_review"]["outside_range"]} == {
        "Alanine aminotransferase (ALT)",
        "Low Density Lipoprotein Cholesterol",
    }
    assert [item["name"] for item in data["connections"]] == ["Maple Clinic", "Allied Health"]


def test_a_patient_without_vitals_or_appointments(client, demo_patients):
    client.post("/api/session/", {"patient": "jenee-turcotte"}, content_type="application/json")
    Record.objects.filter(category="vital").delete()

    data = client.get("/api/overview/").json()

    assert data["blood_pressure"] is None
    assert data["next_appointment"] is None
    assert data["lab_review"]["outside_range"] == []
    assert data["lab_review"]["checked"] == 0
    assert data["lab_review"]["without_range"] > 0


def test_records_filter_by_category_and_page(maya):
    everything = maya.get("/api/records/").json()
    assert len(everything["results"]) == 20
    assert everything["next"]

    for category in ("lab", "visit", "medication", "document"):
        page = maya.get("/api/records/", {"category": category}).json()
        assert page["count"] > 0
        assert {item["category"] for item in page["results"]} == {category}

    assert maya.get("/api/records/", {"category": "x"}).status_code == 400


def test_a_panel_shows_its_results_in_the_labs_order(maya):
    panel = find(maya, "Lipid Panel", category="lab")
    data = maya.get(f"/api/records/{panel['id']}/").json()

    assert [item["title"] for item in data["results"]] == [
        "Total Cholesterol",
        "High Density Lipoprotein Cholesterol",
        "Triglycerides",
        "Low Density Lipoprotein Cholesterol",
    ]
    assert data["results"][3]["range_text"] == "129 or below"
    assert data["results"][3]["flag"] == "high"
    assert data["fhir"]["resourceType"] == "DiagnosticReport"


def test_a_result_shows_its_trend(maya):
    ldl = Record.objects.filter(code="18262-6", value=134).get()
    trend = maya.get(f"/api/records/{ldl.id}/").json()["trend"]

    values = [point["value"] for point in trend["points"]]
    assert values[-2:] == [114, 134]
    assert len(values) >= 4
    assert (trend["range_low"], trend["range_high"]) == (None, 129)


def test_a_document_shows_its_text(maya):
    note = find(maya, "Cardiology follow-up note", category="document")
    data = maya.get(f"/api/records/{note['id']}/").json()

    assert "normal sinus rhythm" in data["text"]
    assert {"label": "Author", "value": "Dr. Daniel Okafor"} in data["details"]
