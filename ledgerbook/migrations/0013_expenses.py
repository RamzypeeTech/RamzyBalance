import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ("ledgerbook", "0012_weekly_invoice_reminders"),
    ]

    operations = [
        migrations.CreateModel(
            name="Expense",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("amount", models.DecimalField(decimal_places=2, max_digits=14)),
                ("category", models.CharField(choices=[("stock_restock", "Stock / Inventory Restock"), ("transport_delivery", "Transport & Waybill / Delivery"), ("fuel_generator", "Fuel / Diesel / Generator"), ("staff_wages", "Staff Salaries & Wages"), ("rent_levies", "Shop Rent & Market Levies"), ("utilities_misc", "Utilities & Miscellaneous")], max_length=32)),
                ("expense_date", models.DateField()),
                ("note", models.CharField(blank=True, max_length=300)),
                ("is_void", models.BooleanField(default=False)),
                ("voided_at", models.DateTimeField(blank=True, null=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("created_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="recorded_business_expenses", to=settings.AUTH_USER_MODEL)),
                ("organization", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="expenses", to="ledgerbook.organization")),
                ("voided_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="voided_business_expenses", to=settings.AUTH_USER_MODEL)),
            ],
            options={"ordering": ("-expense_date", "-id")},
        ),
        migrations.AddIndex(
            model_name="expense",
            index=models.Index(fields=["organization", "expense_date"], name="expense_org_date_idx"),
        ),
        migrations.AddIndex(
            model_name="expense",
            index=models.Index(fields=["organization", "is_void", "expense_date"], name="expense_org_void_idx"),
        ),
    ]
