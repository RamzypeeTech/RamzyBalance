from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [
        ("ledgerbook", "0007_remove_ledgerentry_ledger_amounts_nonnegative_and_more"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="StaffMember",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("role", models.CharField(choices=[("Owner / Administrator", "Owner / Administrator"), ("Sales Manager", "Sales Manager"), ("Cashier / Sales Representative", "Cashier / Sales Representative")], default="Cashier / Sales Representative", max_length=80)),
                ("phone", models.CharField(max_length=32)),
                ("branch", models.CharField(blank=True, max_length=160)),
                ("is_active", models.BooleanField(default=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("organization", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="staff_members", to="ledgerbook.organization")),
                ("user", models.OneToOneField(on_delete=django.db.models.deletion.CASCADE, related_name="staff_membership", to=settings.AUTH_USER_MODEL)),
            ],
            options={"ordering": ("user__first_name", "user__last_name", "id")},
        ),
        migrations.AddConstraint(
            model_name="staffmember",
            constraint=models.UniqueConstraint(fields=("organization", "user"), name="unique_org_staff_user"),
        ),
    ]
