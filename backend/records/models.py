import uuid

from django.db import models


class Visitor(models.Model):
    """An anonymous person using the demo. The Django session holds the id."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    active_patient = models.ForeignKey(
        "Patient", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    def __str__(self):
        return str(self.id)


class Patient(models.Model):
    """A synthetic patient.

    Bundled demo patients have a demo_key and no owner, and every visitor can read them.
    A patient imported from a sandbox EHR belongs to the visitor who connected it.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(
        Visitor, null=True, blank=True, on_delete=models.CASCADE, related_name="patients"
    )
    demo_key = models.SlugField(null=True, blank=True, unique=True)
    given_name = models.CharField(max_length=200)
    family_name = models.CharField(max_length=200)
    birth_date = models.DateField(null=True, blank=True)
    gender = models.CharField(max_length=20, blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                name="patient_is_demo_or_owned",
                condition=(
                    models.Q(owner__isnull=True, demo_key__isnull=False)
                    | models.Q(owner__isnull=False, demo_key__isnull=True)
                ),
            )
        ]

    def __str__(self):
        return self.full_name

    @property
    def full_name(self):
        return f"{self.given_name} {self.family_name}".strip()


class Connection(models.Model):
    """One organization that shares records for a patient."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="connections")
    name = models.CharField(max_length=200)
    specialty = models.CharField(max_length=200, blank=True)
    connected_at = models.DateTimeField()
    last_synced_at = models.DateTimeField()

    def __str__(self):
        return self.name


class Record(models.Model):
    """A FHIR R4 resource.

    `raw` is the resource as received. The other columns are read from it, so that the app
    can filter and sort without parsing JSON.
    """

    class Category(models.TextChoices):
        LAB = "lab"
        VISIT = "visit"
        MEDICATION = "medication"
        DOCUMENT = "document"
        VITAL = "vital"
        CONDITION = "condition"
        ALLERGY = "allergy"
        IMMUNIZATION = "immunization"
        APPOINTMENT = "appointment"
        OTHER = "other"

    class Flag(models.TextChoices):
        UNKNOWN = ""
        NORMAL = "normal"
        HIGH = "high"
        LOW = "low"
        ABNORMAL = "abnormal"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    connection = models.ForeignKey(Connection, on_delete=models.CASCADE, related_name="records")
    resource_type = models.CharField(max_length=40)
    fhir_id = models.CharField(max_length=64)
    category = models.CharField(max_length=20, choices=Category)
    title = models.CharField(max_length=300)
    code = models.CharField(max_length=100, blank=True)
    status = models.CharField(max_length=40, blank=True)
    date = models.DateField(null=True, blank=True)
    # FHIR allows "2019" and "2019-03", so keep what was written for display.
    date_text = models.CharField(max_length=10, blank=True)
    value = models.FloatField(null=True, blank=True)
    value_text = models.CharField(max_length=300, blank=True)
    unit = models.CharField(max_length=60, blank=True)
    range_low = models.FloatField(null=True, blank=True)
    range_high = models.FloatField(null=True, blank=True)
    flag = models.CharField(max_length=10, choices=Flag, blank=True, default="")
    # False for a result that belongs to a panel: the panel is the row in the list.
    listed = models.BooleanField(default=True)
    raw = models.JSONField()

    class Meta:
        ordering = [models.F("date").desc(nulls_last=True), "title", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["connection", "resource_type", "fhir_id"], name="unique_fhir_resource"
            )
        ]
        indexes = [models.Index(fields=["connection", "category", "-date"])]

    def __str__(self):
        return f"{self.resource_type}/{self.fhir_id}"


class SmartGrant(models.Model):
    """Access that a visitor gave through SMART on FHIR. Tokens are encrypted."""

    connection = models.OneToOneField(
        Connection, on_delete=models.CASCADE, related_name="smart_grant"
    )
    provider = models.CharField(max_length=40)
    fhir_patient_id = models.CharField(max_length=64)
    access_token_encrypted = models.TextField()
    refresh_token_encrypted = models.TextField(blank=True)
    expires_at = models.DateTimeField()

    def __str__(self):
        return f"{self.provider} grant"


class AiCall(models.Model):
    """One request to Claude, kept to enforce the monthly spending cap. Holds no content."""

    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    kind = models.CharField(max_length=20)
    model = models.CharField(max_length=60)
    input_tokens = models.PositiveIntegerField(default=0)
    output_tokens = models.PositiveIntegerField(default=0)
    # The highest possible cost until the call ends, then the actual cost.
    cost_usd = models.DecimalField(max_digits=10, decimal_places=6)

    def __str__(self):
        return f"{self.kind} ${self.cost_usd}"
