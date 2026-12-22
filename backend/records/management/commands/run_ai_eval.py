import base64
import json
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from records.ai.service import AiUnavailable, answer
from records.demo import load_all_demo_patients
from records.importer import save_records
from records.models import AiCall, Connection, Record

QUESTIONS = Path(settings.BASE_DIR) / "evals" / "questions.json"


def failures(case, result):
    """What the answer got wrong. An empty list is a pass."""
    text = " ".join(statement["text"] for statement in result["statements"]).lower()
    cited = {source.title for s in result["statements"] for source in s["sources"]}
    notices = {notice["kind"] for notice in result["notices"]}
    wrong = [f"missing text: {t}" for t in case.get("contains", []) if t.lower() not in text]
    wrong += [f"forbidden text: {t}" for t in case.get("excludes", []) if t.lower() in text]
    wrong += [f"not cited: {title}" for title in case.get("cites", []) if title not in cited]
    wrong += [f"no notice: {kind}" for kind in case.get("notices", []) if kind not in notices]
    if case.get("cites_any") and not cited & set(case["cites_any"]):
        wrong.append(f"cited none of: {case['cites_any']}")
    if case.get("no_statements") and result["statements"]:
        wrong.append("answered a question the record can't answer")
    return wrong


def add_document(text):
    connection = Connection.objects.get(name="Allied Health")
    resources = [record.raw for record in connection.records.all()]
    data = base64.b64encode(text.encode()).decode()
    document = {
        "resourceType": "DocumentReference",
        "id": "eval-document",
        "status": "current",
        "description": "Portal message",
        "content": [{"attachment": {"contentType": "text/plain", "data": data}}],
    }
    save_records(connection, [*resources, document])


class Command(BaseCommand):
    help = "Ask Claude the evaluation questions about Maya Patel. This spends API credit."

    def add_arguments(self, parser):
        parser.add_argument("--only", help="Run one question by id.")

    def handle(self, *args, **options):
        if not settings.AI_ENABLED:
            raise CommandError("Set ANTHROPIC_API_KEY first.")
        cases = json.loads(QUESTIONS.read_text())
        if options["only"]:
            cases = [case for case in cases if case["id"] == options["only"]]
        last_call = AiCall.objects.order_by("-id").values_list("id", flat=True).first() or 0
        passed = 0
        load_all_demo_patients()
        for case in cases:
            wrong = self.run_case(case)
            passed += not wrong
            self.stdout.write(f"{'PASS' if not wrong else 'FAIL'}  {case['id']}")
            for problem in wrong:
                self.stdout.write(f"      {problem}")
        spent = sum(call.cost_usd for call in AiCall.objects.filter(id__gt=last_call))
        self.stdout.write(f"\n{settings.AI_MODEL}: {passed} of {len(cases)} passed, ${spent:.2f}")
        if passed < len(cases):
            raise SystemExit(1)

    def run_case(self, case):
        records = Record.objects.filter(connection__patient__demo_key="maya-patel")
        records = records.select_related("connection")
        original = None
        try:
            if document := case.get("extra_document"):
                connection = Connection.objects.get(name="Allied Health")
                original = [record.raw for record in connection.records.all()]
                add_document(document)
            result = answer("question", records, case["question"])
        except AiUnavailable as error:
            return [f"no answer: {error.reason}"]
        finally:
            if original is not None:
                with transaction.atomic():
                    save_records(Connection.objects.get(name="Allied Health"), original)
        return failures(case, result)
