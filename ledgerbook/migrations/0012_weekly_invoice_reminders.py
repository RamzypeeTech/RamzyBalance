from datetime import timedelta

from django.db import migrations, models
import django.utils.timezone


def anchor_reminders_to_invoice_date(apps, schema_editor):
    database = schema_editor.connection.alias
    Reminder = apps.get_model("ledgerbook", "InvoiceReminder")
    LedgerEntry = apps.get_model("ledgerbook", "LedgerEntry")

    for reminder in Reminder.objects.using(database).all().iterator():
        invoice_date = LedgerEntry.objects.using(database).filter(
            organization_id=reminder.organization_id,
            reference=reminder.invoice_id,
            entry_type="credit_sale",
        ).values_list("posted_at", flat=True).first()
        owing_since = invoice_date or reminder.created_at
        values = {"owing_since": owing_since}
        if reminder.is_active:
            values["next_reminder_at"] = owing_since + timedelta(days=7)
        Reminder.objects.using(database).filter(pk=reminder.pk).update(**values)


class Migration(migrations.Migration):
    dependencies = [
        ("ledgerbook", "0011_invoice_reminders"),
    ]

    operations = [
        migrations.AddField(
            model_name="invoicereminder",
            name="owing_since",
            field=models.DateTimeField(default=django.utils.timezone.now),
        ),
        migrations.RunPython(anchor_reminders_to_invoice_date, migrations.RunPython.noop),
    ]
