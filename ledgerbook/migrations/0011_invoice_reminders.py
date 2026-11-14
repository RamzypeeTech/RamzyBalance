from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [
        ("ledgerbook", "0010_subscription_plan_limits"),
    ]

    operations = [
        migrations.CreateModel(
            name="InvoiceReminder",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("invoice_id", models.CharField(max_length=40)),
                ("next_reminder_at", models.DateTimeField()),
                ("last_reminder_at", models.DateTimeField(blank=True, null=True)),
                ("reminder_count", models.PositiveIntegerField(default=0)),
                ("is_active", models.BooleanField(default=True)),
                ("completed_at", models.DateTimeField(blank=True, null=True)),
                ("thank_you_sent_at", models.DateTimeField(blank=True, null=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("customer", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="invoice_reminders", to="ledgerbook.customer")),
                ("organization", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="invoice_reminders", to="ledgerbook.organization")),
            ],
            options={"ordering": ("next_reminder_at", "id")},
        ),
        migrations.AddConstraint(
            model_name="invoicereminder",
            constraint=models.UniqueConstraint(fields=("organization", "invoice_id"), name="unique_invoice_reminder_per_org"),
        ),
        migrations.AddIndex(
            model_name="invoicereminder",
            index=models.Index(fields=["organization", "is_active", "next_reminder_at"], name="invoice_reminder_org_due_idx"),
        ),
        migrations.AddIndex(
            model_name="invoicereminder",
            index=models.Index(fields=["customer", "is_active"], name="invoice_reminder_customer_idx"),
        ),
    ]
