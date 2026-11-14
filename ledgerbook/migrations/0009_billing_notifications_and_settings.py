import datetime

from django.db import migrations, models
import django.db.models.deletion
from django.utils import timezone


def seed_subscriptions(apps, schema_editor):
    Organization = apps.get_model("ledgerbook", "Organization")
    Subscription = apps.get_model("ledgerbook", "OrganizationSubscription")
    today = timezone.localdate()
    expires = today + datetime.timedelta(days=30)
    for organization in Organization.objects.filter(onboarding_complete=True).iterator():
        Subscription.objects.get_or_create(
            organization_id=organization.pk,
            defaults={
                "plan_id": "trial", "plan_name": "Free Trial", "status": "trialing",
                "price": 0, "currency": "NGN", "customer_limit": 200,
                "starts_at": today, "expires_at": expires, "next_billing_date": expires,
                "trial_used": True, "trial_starts_at": today, "trial_expires_at": expires,
                "payment_status": "no_payment_required",
                "payment_method": "No Payment Required During 30-Day Trial", "auto_renew": False,
            },
        )


class Migration(migrations.Migration):
    dependencies = [
        ("ledgerbook", "0008_staffmember"),
    ]

    operations = [
        migrations.AddField("organization", "tax_id", models.CharField(blank=True, max_length=80)),
        migrations.AddField("organization", "logo_data", models.TextField(blank=True)),
        migrations.AddField("organization", "app_settings", models.JSONField(blank=True, default=dict)),
        migrations.CreateModel(
            name="OrganizationSubscription",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("plan_id", models.CharField(default="trial", max_length=20)),
                ("plan_name", models.CharField(default="Free Trial", max_length=80)),
                ("status", models.CharField(default="trialing", max_length=20)),
                ("price", models.DecimalField(decimal_places=2, default=0, max_digits=12)),
                ("currency", models.CharField(default="NGN", max_length=3)),
                ("billing_interval", models.CharField(default="monthly", max_length=20)),
                ("customer_limit", models.PositiveIntegerField(default=200)),
                ("starts_at", models.DateField(blank=True, null=True)),
                ("expires_at", models.DateField(blank=True, null=True)),
                ("next_billing_date", models.DateField(blank=True, null=True)),
                ("trial_used", models.BooleanField(default=False)),
                ("trial_starts_at", models.DateField(blank=True, null=True)),
                ("trial_expires_at", models.DateField(blank=True, null=True)),
                ("payment_status", models.CharField(default="no_payment_required", max_length=30)),
                ("payment_method", models.CharField(blank=True, default="No Payment Required During 30-Day Trial", max_length=160)),
                ("auto_renew", models.BooleanField(default=False)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("organization", models.OneToOneField(on_delete=django.db.models.deletion.CASCADE, related_name="subscription", to="ledgerbook.organization")),
            ],
        ),
        migrations.CreateModel(
            name="SubscriptionBillingRecord",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("reference", models.CharField(max_length=80)),
                ("invoice_no", models.CharField(blank=True, max_length=80)),
                ("plan_id", models.CharField(max_length=20)),
                ("plan_name", models.CharField(max_length=100)),
                ("amount", models.DecimalField(decimal_places=2, max_digits=12)),
                ("currency", models.CharField(default="NGN", max_length=3)),
                ("date", models.DateField(default=timezone.localdate)),
                ("method", models.CharField(max_length=160)),
                ("status", models.CharField(default="Pending", max_length=20)),
                ("period", models.CharField(blank=True, max_length=100)),
                ("action_type", models.CharField(default="subscribe", max_length=20)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("organization", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="billing_records", to="ledgerbook.organization")),
            ],
            options={"ordering": ("-date", "-id")},
        ),
        migrations.AddConstraint(
            model_name="subscriptionbillingrecord",
            constraint=models.UniqueConstraint(fields=("organization", "reference"), name="unique_billing_reference_per_org"),
        ),
        migrations.CreateModel(
            name="OrganizationNotification",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("reference_key", models.CharField(max_length=100)),
                ("type", models.CharField(default="info", max_length=20)),
                ("category", models.CharField(max_length=40)),
                ("title", models.CharField(max_length=180)),
                ("message", models.CharField(max_length=1000)),
                ("is_read", models.BooleanField(default=False)),
                ("created_at", models.DateTimeField(default=timezone.now)),
                ("customer", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="notifications", to="ledgerbook.customer")),
                ("organization", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="notifications", to="ledgerbook.organization")),
            ],
            options={"ordering": ("-created_at", "-id")},
        ),
        migrations.AddConstraint(
            model_name="organizationnotification",
            constraint=models.UniqueConstraint(fields=("organization", "reference_key"), name="unique_notification_ref_per_org"),
        ),
        migrations.RunPython(seed_subscriptions, migrations.RunPython.noop),
    ]
