import django.db.models.deletion
import django.utils.timezone
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("ledgerbook", "0004_dashboard_records")]

    operations = [
        migrations.AddField(model_name="inventoryproduct", name="category", field=models.CharField(default="General Goods", max_length=120)),
        migrations.AddField(model_name="inventoryproduct", name="supplier", field=models.CharField(blank=True, max_length=200)),
        migrations.AddField(model_name="inventoryproduct", name="description", field=models.CharField(blank=True, max_length=500)),
        migrations.AddField(model_name="inventoryproduct", name="selling_price", field=models.DecimalField(decimal_places=2, default=0, max_digits=14)),
        migrations.AddField(model_name="inventoryproduct", name="cost_price", field=models.DecimalField(decimal_places=2, default=0, max_digits=14)),
        migrations.AddField(model_name="inventoryproduct", name="created_at", field=models.DateTimeField(default=django.utils.timezone.now, editable=False)),
        migrations.CreateModel(
            name="StockMovement",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("movement_type", models.CharField(choices=[("initial", "Initial Stock"), ("add", "Stock Added"), ("remove", "Stock Removed")], max_length=20)),
                ("quantity", models.DecimalField(decimal_places=3, max_digits=14)),
                ("previous_quantity", models.DecimalField(decimal_places=3, max_digits=14)),
                ("new_quantity", models.DecimalField(decimal_places=3, max_digits=14)),
                ("note", models.CharField(blank=True, max_length=300)),
                ("actor_name", models.CharField(blank=True, max_length=150)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("organization", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="stock_movements", to="ledgerbook.organization")),
                ("product", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="stock_movements", to="ledgerbook.inventoryproduct")),
            ],
            options={"ordering": ("-created_at", "-id")},
        ),
    ]
