from datetime import timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand
from django.core.mail import send_mail
from django.utils import timezone

from ledgerbook.models import Customer, LedgerEntry, PaymentReminderLog


class Command(BaseCommand):
    help = "Send owing and overdue customer reminders using Gmail SMTP or record in-app notices."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true")
        parser.add_argument("--due-soon-days", type=int, default=3)

    def handle(self, *args, **options):
        now = timezone.now()
        cutoff = now - timedelta(days=3)
        sent = recorded = failed = 0
        for customer in Customer.objects.filter(is_active=True).select_related("organization"):
            entries = LedgerEntry.objects.filter(organization=customer.organization, customer=customer, status="Posted")
            owed = sum((entry.debit - entry.credit for entry in entries), Decimal("0"))
            if owed <= 0:
                continue
            recent = PaymentReminderLog.objects.filter(customer=customer, created_at__gte=cutoff, status__in=("sent", "recorded")).exists()
            if recent:
                continue
            if options["dry_run"]:
                self.stdout.write(f"Would remind {customer.business_name}: {customer.organization.currency} {owed:,.2f}")
                continue
            body = (f"Hello {customer.full_name},\n\nYour outstanding balance with {customer.organization.name} is "
                    f"{customer.organization.currency} {owed:,.2f}. Please contact the business if you have already paid.\n")
            if customer.email:
                try:
                    send_mail("Payment reminder", body, None, [customer.email], fail_silently=False)
                    PaymentReminderLog.objects.create(organization=customer.organization, customer=customer, channel="email", amount_owed=owed, status="sent", sent_at=now)
                    sent += 1
                except Exception as exc:
                    PaymentReminderLog.objects.create(organization=customer.organization, customer=customer, channel="email", amount_owed=owed, status="failed", error_message=str(exc)[:500])
                    failed += 1
            else:
                PaymentReminderLog.objects.create(organization=customer.organization, customer=customer, channel="in_app", amount_owed=owed, status="recorded", sent_at=now)
                recorded += 1
        self.stdout.write(self.style.SUCCESS(f"Reminder run complete: {sent} sent, {recorded} in-app, {failed} failed."))
