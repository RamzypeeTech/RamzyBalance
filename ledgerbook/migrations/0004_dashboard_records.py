import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models
import django.utils.timezone


class Migration(migrations.Migration):
    dependencies = [
        ("ledgerbook", "0003_organization_business_type_other_and_owner_role"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="Customer",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("business_name", models.CharField(max_length=200)),
                ("full_name", models.CharField(max_length=150)),
                ("phone", models.CharField(blank=True, max_length=32)),
                ("email", models.EmailField(blank=True, max_length=254)),
                ("credit_limit", models.DecimalField(decimal_places=2, default=0, max_digits=14)),
                ("is_suspended", models.BooleanField(default=False)),
                ("is_active", models.BooleanField(default=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("organization", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="customers", to="ledgerbook.organization")),
            ],
            options={"ordering": ("business_name", "id"), "indexes": [models.Index(fields=["organization", "is_active"], name="ledgerbook__organiz_37d42a_idx")]},
        ),
        migrations.CreateModel(
            name="InventoryProduct",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("name", models.CharField(max_length=200)),
                ("sku", models.CharField(blank=True, max_length=80)),
                ("quantity", models.DecimalField(decimal_places=3, default=0, max_digits=14)),
                ("low_stock_threshold", models.DecimalField(decimal_places=3, default=0, max_digits=14)),
                ("unit", models.CharField(default="units", max_length=40)),
                ("is_active", models.BooleanField(default=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("organization", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="inventory_products", to="ledgerbook.organization")),
            ],
            options={"ordering": ("name", "id"), "indexes": [models.Index(fields=["organization", "is_active"], name="ledgerbook__organiz_4f76df_idx")]},
        ),
        migrations.CreateModel(
            name="LedgerEntry",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("reference", models.CharField(max_length=40)),
                ("entry_type", models.CharField(choices=[("credit_sale", "Credit Sale"), ("payment", "Payment"), ("adjustment", "Adjustment")], max_length=20)),
                ("description", models.CharField(blank=True, max_length=300)),
                ("debit", models.DecimalField(decimal_places=2, default=0, max_digits=14)),
                ("credit", models.DecimalField(decimal_places=2, default=0, max_digits=14)),
                ("due_date", models.DateField(blank=True, null=True)),
                ("posted_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("status", models.CharField(default="Posted", max_length=30)),
                ("customer", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="ledger_entries", to="ledgerbook.customer")),
                ("organization", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="ledger_entries", to="ledgerbook.organization")),
            ],
            options={"ordering": ("-posted_at", "-id"), "indexes": [models.Index(fields=["organization", "posted_at"], name="ledgerbook__organiz_8965db_idx"), models.Index(fields=["customer", "posted_at"], name="ledgerbook__custome_5315ca_idx")]},
        ),
        migrations.AddConstraint(model_name="ledgerentry", constraint=models.UniqueConstraint(fields=("organization", "reference"), name="unique_ledger_reference_per_org")),
        migrations.AddConstraint(model_name="ledgerentry", constraint=models.CheckConstraint(condition=models.Q(("debit__gte", 0), ("credit__gte", 0)), name="ledger_amounts_nonnegative")),
        migrations.AddConstraint(model_name="ledgerentry", constraint=models.CheckConstraint(condition=models.Q(models.Q(("debit__gt", 0), ("credit__gt", 0), _negated=True)), name="ledger_one_sided_entry")),
    ]
