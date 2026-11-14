from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("ledgerbook", "0001_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="organization",
            name="terms_accepted_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
