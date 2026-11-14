from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("ledgerbook", "0005_inventory_details_and_stock_movements")]

    operations = [
        migrations.AddField(model_name="customer", name="address", field=models.CharField(blank=True, max_length=300)),
        migrations.AddField(model_name="customer", name="notes", field=models.CharField(blank=True, max_length=1000)),
        migrations.AddField(model_name="customer", name="credit_terms", field=models.PositiveSmallIntegerField(default=14)),
        migrations.AddField(model_name="ledgerentry", name="details", field=models.JSONField(blank=True, default=dict)),
    ]
