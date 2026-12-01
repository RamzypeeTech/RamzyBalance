from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("ledgerbook", "0014_owner_control_room")]
    operations = [
        migrations.AddField("organizationsubscription", "paystack_customer_code", models.CharField(blank=True, max_length=64)),
        migrations.AddField("organizationsubscription", "paystack_subscription_code", models.CharField(blank=True, max_length=64)),
        migrations.AddField("organizationsubscription", "paystack_email_token", models.CharField(blank=True, max_length=128)),
    ]
