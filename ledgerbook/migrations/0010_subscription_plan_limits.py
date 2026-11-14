from django.db import migrations, models


def update_plan_values(apps, schema_editor):
    Subscription = apps.get_model("ledgerbook", "OrganizationSubscription")
    Subscription.objects.filter(plan_id="trial").update(customer_limit=25)
    Subscription.objects.filter(plan_id="basic").update(price=7000, customer_limit=100)
    Subscription.objects.filter(plan_id="pro").update(customer_limit=None)


def restore_plan_values(apps, schema_editor):
    Subscription = apps.get_model("ledgerbook", "OrganizationSubscription")
    Subscription.objects.filter(plan_id="trial").update(customer_limit=200)
    Subscription.objects.filter(plan_id="basic").update(price=5000, customer_limit=50)
    Subscription.objects.filter(plan_id="pro").update(customer_limit=200)


class Migration(migrations.Migration):
    dependencies = [
        ("ledgerbook", "0009_billing_notifications_and_settings"),
    ]

    operations = [
        migrations.AlterField(
            model_name="organizationsubscription",
            name="customer_limit",
            field=models.PositiveIntegerField(blank=True, default=25, null=True),
        ),
        migrations.RunPython(update_plan_values, restore_plan_values),
    ]
