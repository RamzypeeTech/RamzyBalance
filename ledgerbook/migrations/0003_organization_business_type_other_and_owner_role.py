from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("ledgerbook", "0002_organization_terms_accepted_at"),
    ]

    operations = [
        migrations.AddField(
            model_name="organization",
            name="business_type_other",
            field=models.CharField(blank=True, max_length=120),
        ),
        migrations.AddField(
            model_name="organization",
            name="owner_role",
            field=models.CharField(blank=True, default="Managing Director", max_length=120),
        ),
    ]
