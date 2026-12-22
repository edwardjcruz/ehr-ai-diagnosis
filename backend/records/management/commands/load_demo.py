from django.core.management.base import BaseCommand

from records.demo import load_all_demo_patients
from records.models import Record


class Command(BaseCommand):
    help = "Load the bundled synthetic patients, with dates moved so they look current."

    def handle(self, *args, **options):
        for patient in load_all_demo_patients():
            count = Record.objects.filter(connection__patient=patient).count()
            self.stdout.write(f"{patient.full_name}: {count} records")
