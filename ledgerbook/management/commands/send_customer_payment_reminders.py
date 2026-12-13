from collections import defaultdict
from datetime import datetime, timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand
from django.utils import timezone

from ledgerbook.models import Customer, InvoiceReminder, Organization
from ledgerbook.views import (
    DEFAULT_ORG_SETTINGS,
    _customer_balance,
    _invoice_summaries,
    _send_customer_invoice_reminder,
    _send_customer_payment_thank_you,
    _subscription_for,
)


class Command(BaseCommand):
    help = "Send customer reminders 3 days and 1 day before due, on the due date, then daily while overdue."

    def handle(self, *args, **options):
        now = timezone.now()
        first_reminder_due = 0
        followups_sent = 0
        thank_yous_sent = 0
        skipped_no_contact = 0
        skipped_preference = 0
        failed = 0

        for organization in Organization.objects.filter(onboarding_complete=True).iterator():
            subscription = _subscription_for(organization)
            invoices = _invoice_summaries(organization)
            invoices_by_id = {str(row["id"]): row for row in invoices}
            settings_data = {**DEFAULT_ORG_SETTINGS, **(organization.app_settings or {})}
            customers_by_id = Customer.objects.filter(organization=organization).in_bulk()
            reminders = {
                row.invoice_id: row
                for row in InvoiceReminder.objects.filter(organization=organization).select_related("customer")
            }

            # Backfill outstanding invoices created before reminders were enabled.
            for invoice_id, invoice in invoices_by_id.items():
                if invoice_id in reminders:
                    continue
                customer_id = int(invoice["customerId"])
                customer = customers_by_id.get(customer_id)
                if customer is None:
                    continue
                owing = Decimal(str(invoice["remainingBalance"])) > 0
                owing_since = datetime.fromisoformat(invoice["owingSince"])
                due_date = datetime.fromisoformat(invoice["dueDate"]).date()
                first_send_at = timezone.make_aware(datetime.combine(due_date - timedelta(days=3), datetime.min.time()))
                reminder = InvoiceReminder.objects.create(
                    organization=organization,
                    customer=customer,
                    invoice_id=invoice_id,
                    owing_since=owing_since,
                    next_reminder_at=first_send_at,
                    is_active=owing,
                    completed_at=None if owing else now,
                    thank_you_sent_at=None if owing else now,
                )
                reminders[invoice_id] = reminder

            # Reconcile paid, reopened, and adjusted invoices against the current ledger.
            for invoice_id, reminder in reminders.items():
                invoice = invoices_by_id.get(invoice_id)
                if invoice is None:
                    if reminder.is_active:
                        reminder.is_active = False
                        reminder.completed_at = reminder.completed_at or now
                        reminder.save(update_fields=["is_active", "completed_at", "updated_at"])
                    continue
                owing = Decimal(str(invoice["remainingBalance"])) > 0
                if owing and not reminder.is_active:
                    reminder.is_active = True
                    reminder.completed_at = None
                    reminder.owing_since = now
                    due_date = datetime.fromisoformat(invoice["dueDate"]).date()
                    reminder.next_reminder_at = timezone.make_aware(datetime.combine(due_date - timedelta(days=3), datetime.min.time()))
                    reminder.save(update_fields=["is_active", "completed_at", "owing_since", "next_reminder_at", "updated_at"])
                elif owing and reminder.is_active:
                    # Normalize reminders created by older weekly-from-sale logic.
                    due_date = datetime.fromisoformat(invoice["dueDate"]).date()
                    if reminder.last_reminder_at is None:
                        scheduled_date = due_date - timedelta(days=3)
                    elif timezone.localtime(reminder.last_reminder_at).date() < due_date - timedelta(days=1):
                        scheduled_date = due_date - timedelta(days=1)
                    elif timezone.localtime(reminder.last_reminder_at).date() < due_date:
                        scheduled_date = due_date
                    else:
                        scheduled_date = timezone.localtime(reminder.last_reminder_at).date() + timedelta(days=1)
                    scheduled_at = timezone.make_aware(datetime.combine(scheduled_date, datetime.min.time()))
                    if reminder.next_reminder_at != scheduled_at:
                        reminder.next_reminder_at = scheduled_at
                        reminder.save(update_fields=["next_reminder_at", "updated_at"])
                elif not owing and reminder.is_active:
                    reminder.is_active = False
                    reminder.completed_at = reminder.completed_at or now
                    reminder.save(update_fields=["is_active", "completed_at", "updated_at"])

            # Send an invoice thank-you once its balance reaches zero. This also retries
            # a message that could not be delivered during the payment request.
            thank_you_rows = InvoiceReminder.objects.filter(
                organization=organization,
                is_active=False,
                completed_at__isnull=False,
                thank_you_sent_at__isnull=True,
            ).select_related("customer")
            for reminder in thank_you_rows:
                invoice = invoices_by_id.get(reminder.invoice_id)
                if invoice is None or Decimal(str(invoice["remainingBalance"])) > 0:
                    continue
                total_paid = Decimal(str(invoice["amountPaid"]))
                remaining_balance = _customer_balance(reminder.customer)["balance"]
                if _send_customer_payment_thank_you(
                    organization, reminder.customer, [reminder.invoice_id], total_paid, remaining_balance
                ):
                    reminder.thank_you_sent_at = now
                    reminder.save(update_fields=["thank_you_sent_at", "updated_at"])
                    thank_yous_sent += 1
                else:
                    failed += 1

            # Keep retrying missed completed-payment thank-yous for all plans. Only
            # Send configured customer reminders for every organization with an
            # active/trialing workspace; subscription billing is separate.
            if subscription.status not in {"active", "trialing"}:
                continue

            email_enabled = settings_data.get("emailNotifications", True)
            sms_enabled = settings_data.get("smsPaymentAlerts", True)
            whatsapp_enabled = settings_data.get("whatsappPaymentAlerts", True)
            if not email_enabled and not sms_enabled and not whatsapp_enabled:
                skipped_preference += InvoiceReminder.objects.filter(
                    organization=organization, is_active=True, next_reminder_at__lte=now
                ).count()
                continue

            due_rows = InvoiceReminder.objects.filter(
                organization=organization,
                is_active=True,
                next_reminder_at__lte=now,
            ).select_related("customer")
            due_by_customer = defaultdict(list)
            for reminder in due_rows:
                due_by_customer[reminder.customer_id].append(reminder)

            for customer_id, due_reminders in due_by_customer.items():
                customer = due_reminders[0].customer
                if not customer.is_active:
                    continue
                if not ((email_enabled and customer.email) or (sms_enabled and customer.phone) or (whatsapp_enabled and customer.phone)):
                    skipped_no_contact += 1
                    continue

                # One consolidated email per customer per cycle, including all current
                # outstanding invoices, so multiple invoices do not cause email bursts.
                due_invoice_ids = {row.invoice_id for row in due_reminders}
                outstanding = [
                    row for row in invoices
                    if str(row["customerId"]) == str(customer_id)
                    and str(row["id"]) in due_invoice_ids
                    and Decimal(str(row["remainingBalance"])) > 0
                ]
                if not outstanding:
                    continue
                if _send_customer_invoice_reminder(organization, customer, outstanding):
                    first_reminder_due += sum(1 for row in due_reminders if row.reminder_count == 0)
                    followups_sent += sum(1 for row in due_reminders if row.reminder_count > 0)
                    outstanding_ids = [str(row["id"]) for row in outstanding]
                    for reminder in InvoiceReminder.objects.filter(
                        organization=organization,
                        customer_id=customer_id,
                        invoice_id__in=outstanding_ids,
                        is_active=True,
                    ):
                        invoice = invoices_by_id.get(reminder.invoice_id)
                        due_date = datetime.fromisoformat(invoice["dueDate"]).date()
                        one_day_before = due_date - timedelta(days=1)
                        next_send_date = (
                            due_date - timedelta(days=1)
                            if now.date() < one_day_before
                            else due_date
                            if now.date() < due_date
                            else now.date() + timedelta(days=1)
                        )
                        reminder.last_reminder_at = now
                        reminder.next_reminder_at = timezone.make_aware(datetime.combine(next_send_date, datetime.min.time()))
                        reminder.reminder_count += 1
                        reminder.save(update_fields=["last_reminder_at", "next_reminder_at", "reminder_count", "updated_at"])
                else:
                    failed += 1

        self.stdout.write(self.style.SUCCESS(
            f"Reminder run complete: {first_reminder_due} first reminders, "
            f"{followups_sent} follow-up invoice reminders, {thank_yous_sent} thank-you emails, "
            f"{skipped_no_contact} customers without an enabled contact channel, {skipped_preference} preference skips, {failed} delivery failures."
        ))
