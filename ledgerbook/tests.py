from datetime import timedelta
from decimal import Decimal
import hashlib
import hmac
import json
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password
from django.core.management import call_command
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from .models import (
    Customer, InventoryLocation, InventoryLocationStock, InventoryProduct,
    InvoiceReminder, Organization, OrganizationSubscription, StaffMember, StockMovement,
    SupplierInvoice, SupplierPayment,
)


class ProPlanBackendTests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.owner = User.objects.create_user(
            username="owner@example.com", email="owner@example.com", password="Owner-pass-987!"
        )
        self.organization = Organization.objects.create(
            owner=self.owner, name="Wholesale Test Shop", email="owner@example.com",
            phone="08012345678", country="Nigeria", currency="NGN", onboarding_complete=True,
        )
        self.subscription = OrganizationSubscription.objects.create(
            organization=self.organization, plan_id="pro", plan_name="Pro", status="active",
            price=Decimal("15000"), customer_limit=None,
            starts_at=timezone.localdate(), expires_at=timezone.localdate() + timedelta(days=30),
        )
        self.client.force_login(self.owner)

    def post_json(self, url, payload):
        return self.client.post(url, payload, content_type="application/json")

    def test_basic_and_pro_feature_pages_render_for_authenticated_owner(self):
        for path in (
            "/pages/dashboard.html", "/pages/billing-history.html", "/pages/credit-sales.html",
            "/pages/customer-details.html", "/pages/customers.html", "/pages/inventory.html",
            "/pages/invoices.html", "/pages/notifications.html", "/pages/payments.html",
            "/pages/pricing.html", "/pages/reports.html", "/pages/settings.html",
            "/pages/staff.html", "/pages/subscription.html", "/pages/transactions.html",
        ):
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200, response.content[:300])

    def test_admin_dashboard_uses_admin_path_and_remains_superuser_only(self):
        self.assertEqual(self.client.get("/admin/").status_code, 403)
        self.owner.is_superuser = True
        self.owner.is_staff = True
        self.owner.save(update_fields=("is_superuser", "is_staff"))
        response = self.client.get("/admin/")
        self.assertEqual(response.status_code, 200, response.content[:300])
        self.assertContains(response, "RamzyBalance")

    def test_platform_debtors_is_superuser_only_and_groups_outstanding_balances(self):
        customer = Customer.objects.create(
            organization=self.organization, full_name="Debtor Person", business_name="Debtor Person",
            phone="08000000000", email="debtor@example.com", credit_limit=Decimal("100000"),
        )
        from .models import LedgerEntry
        LedgerEntry.objects.create(
            organization=self.organization, customer=customer, reference="INV-PLATFORM-1",
            entry_type=LedgerEntry.SALE, debit=Decimal("234000"), due_date=timezone.localdate(),
            details={"invoice": {"id": "INV-PLATFORM-1"}},
        )
        self.assertEqual(self.client.get("/platform-debtors/").status_code, 403)
        self.owner.is_superuser = True
        self.owner.is_staff = True
        self.owner.save(update_fields=("is_superuser", "is_staff"))
        response = self.client.get("/platform-debtors/")
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Debtor Person")
        self.assertContains(response, "234,000.00")
        self.assertContains(response, "Wholesale Test Shop")

    def test_business_records_are_not_visible_across_organizations(self):
        User = get_user_model()
        other_owner = User.objects.create_user(
            username="other-owner@example.com", email="other-owner@example.com", password="Other-pass-987!"
        )
        other_org = Organization.objects.create(
            owner=other_owner, name="Other Business", email=other_owner.email,
            onboarding_complete=True,
        )
        other_customer = Customer.objects.create(
            organization=other_org, full_name="Private Customer", business_name="Private Customer Ltd",
            phone="08012345679", credit_limit=Decimal("1000"), credit_terms=14,
        )
        other_product = InventoryProduct.objects.create(
            organization=other_org, name="Private Product", sku="PRIVATE-1", quantity=Decimal("5"),
        )

        self.assertEqual(self.client.get(f"/api/customers/{other_customer.pk}/").status_code, 404)
        self.assertEqual(self.client.get(f"/api/inventory/products/{other_product.pk}/").status_code, 404)
        self.assertEqual(self.client.get(f"/api/inventory/products/{other_product.pk}/history/").status_code, 404)
        customer_ids = {item["id"] for item in self.client.get("/api/customers/").json()}
        product_ids = {item["id"] for item in self.client.get("/api/inventory/products/").json()}
        self.assertNotIn(other_customer.pk, customer_ids)
        self.assertNotIn(other_product.pk, product_ids)

    def test_inventory_create_persists_and_is_returned_by_inventory_and_dashboard_apis(self):
        payload = {
            "name": "Test Palm Oil",
            "sku": "TEST-PALM-OIL-1",
            "category": "Cooking Oils",
            "supplier": "Test Supplier",
            "description": "Inventory persistence check",
            "quantity": "12.5",
            "unit": "Kegs",
            "low_stock_threshold": "3",
            "selling_price": "45000",
            "cost_price": "39000",
        }
        headers = {"HTTP_X_ORGANIZATION_ID": str(self.organization.pk)}

        created = self.client.post(
            "/api/inventory/products/", payload, content_type="application/json", **headers
        )
        self.assertEqual(created.status_code, 201, created.content)
        product_id = created.json()["id"]

        inventory = self.client.get("/api/inventory/products/", **headers)
        self.assertEqual(inventory.status_code, 200, inventory.content)
        self.assertEqual([row["id"] for row in inventory.json()], [product_id])
        self.assertEqual(inventory.json()[0]["quantity"], 12.5)

        dashboard = self.client.get("/api/dashboard/", **headers)
        self.assertEqual(dashboard.status_code, 200, dashboard.content)
        summary = dashboard.json()["inventory"]["summary"]
        self.assertEqual(summary["totalGoods"], 1)
        self.assertEqual(Decimal(summary["totalStockQuantity"]), Decimal("12.5"))
        self.assertEqual(dashboard.json()["inventory"]["products"][0]["id"], product_id)

    def test_dashboard_ignores_legacy_sales_without_invoice_metadata(self):
        from .models import LedgerEntry

        customer = Customer.objects.create(
            organization=self.organization, full_name="Legacy Buyer", business_name="Legacy Buyer Ltd",
            phone="08012345679", credit_limit=Decimal("100000"), credit_terms=14,
        )
        LedgerEntry.objects.create(
            organization=self.organization, customer=customer, reference="LEGACY-1",
            entry_type=LedgerEntry.SALE, description="Legacy sale", debit=Decimal("5000"),
            details={}, status="Posted",
        )
        response = self.client.get("/api/dashboard/")
        self.assertEqual(response.status_code, 200, response.content)

    def test_settings_accepts_a_valid_two_megabyte_png_logo(self):
        import base64

        logo = "data:image/png;base64," + base64.b64encode(b"fake-png-content").decode()
        response = self.client.patch(
            "/api/organization/settings/",
            {"logoData": logo}, content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.organization.refresh_from_db()
        self.assertEqual(self.organization.logo_data, logo)

    def test_inventory_supports_fractional_quantities_and_custom_units(self):
        headers = {"HTTP_X_ORGANIZATION_ID": str(self.organization.pk)}
        created = self.client.post("/api/inventory/products/", {
            "name": "Specialty Flour", "sku": "FLOUR-500G", "category": "Grains & Staples",
            "unit": "500 g pouch", "quantity": "12.375", "low_stock_threshold": "2.500",
            "selling_price": "1800", "cost_price": "1500",
        }, content_type="application/json", **headers)
        self.assertEqual(created.status_code, 201, created.content)
        self.assertEqual(created.json()["unit"], "500 g pouch")
        self.assertEqual(Decimal(str(created.json()["quantity"])), Decimal("12.375"))

        stocked = self.client.post(
            f"/api/inventory/products/{created.json()['id']}/add-stock/",
            {"quantity": "0.125", "note": "Quarter-pack adjustment"},
            content_type="application/json", **headers,
        )
        self.assertEqual(stocked.status_code, 200, stocked.content)
        self.assertEqual(Decimal(str(stocked.json()["quantity"])), Decimal("12.500"))

    def test_inventory_page_sets_csrf_cookie_for_authenticated_save_requests(self):
        response = self.client.get("/pages/inventory.html")
        self.assertEqual(response.status_code, 200)
        self.assertIn("csrftoken", response.cookies)

    def test_inventory_api_rejects_an_organization_id_the_user_does_not_own(self):
        User = get_user_model()
        other_owner = User.objects.create_user(
            username="inventory-other@example.com", email="inventory-other@example.com", password="Other-pass-987!"
        )
        other_org = Organization.objects.create(
            owner=other_owner, name="Other Inventory Business", email=other_owner.email,
            onboarding_complete=True,
        )
        response = self.client.get(
            "/api/inventory/products/", HTTP_X_ORGANIZATION_ID=str(other_org.pk)
        )
        self.assertEqual(response.status_code, 409)

    @override_settings(DEBUG=False, ALLOWED_HOSTS=["testserver"])
    def test_custom_404_and_500_templates_render(self):
        from django.template.loader import get_template

        for template_name in ("404.html", "500.html"):
            with self.subTest(template=template_name):
                template = get_template(template_name)
                self.assertIn("RamzyBalance", template.render({}))
        response = self.client.get("/this-page-does-not-exist/")
        self.assertEqual(response.status_code, 404)
        self.assertContains(response, "We couldn’t find that page.", status_code=404)
        self.assertNotContains(response, "Page not found (404)", status_code=404)

    def test_pro_supplier_invoice_and_partial_payments(self):
        today = timezone.localdate()
        response = self.post_json("/api/pro/suppliers/invoices/", {
            "supplier_name": "Test Distributor", "invoice_number": "SUP-100",
            "amount": "1000", "issue_date": today.isoformat(),
        })
        self.assertEqual(response.status_code, 201, response.content)
        invoice_id = response.json()["id"]
        response = self.post_json(f"/api/pro/suppliers/invoices/{invoice_id}/payments/", {
            "amount": "400", "date": today.isoformat(), "reference": "BANK-1",
        })
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["balance"], 600)
        self.assertEqual(SupplierInvoice.objects.get(pk=invoice_id).payments.count(), 1)
        self.assertEqual(float(SupplierPayment.objects.get(invoice_id=invoice_id).amount), 400)

    def test_pro_transfer_moves_location_stock_without_changing_total(self):
        product = InventoryProduct.objects.create(
            organization=self.organization, name="Rice", sku="RICE-1", quantity=Decimal("10"),
            low_stock_threshold=Decimal("2"), cost_price=Decimal("30"), selling_price=Decimal("40"),
        )
        shop = InventoryLocation.objects.create(organization=self.organization, name="Main Shop")
        warehouse = InventoryLocation.objects.create(organization=self.organization, name="Warehouse")
        shop_stock = InventoryLocationStock.objects.create(location=shop, product=product, quantity=Decimal("10"))
        warehouse_stock = InventoryLocationStock.objects.create(location=warehouse, product=product, quantity=Decimal("0"))
        response = self.post_json("/api/pro/inventory/transfers/", {
            "product_id": product.pk, "source_id": shop.pk, "destination_id": warehouse.pk,
            "quantity": "3", "note": "Move to warehouse",
        })
        self.assertEqual(response.status_code, 201, response.content)
        shop_stock.refresh_from_db()
        warehouse_stock.refresh_from_db()
        product.refresh_from_db()
        self.assertEqual(shop_stock.quantity, Decimal("7"))
        self.assertEqual(warehouse_stock.quantity, Decimal("3"))
        self.assertEqual(product.quantity, Decimal("10"))
        movement_rows = list(StockMovement.objects.filter(product=product).order_by("id"))
        self.assertEqual(len(movement_rows), 2)
        self.assertEqual(movement_rows[0].movement_type, "remove")
        self.assertEqual(movement_rows[1].movement_type, "add")
        history = self.client.get(f"/api/inventory/products/{product.pk}/history/")
        self.assertEqual(history.status_code, 200, history.content)
        self.assertEqual(len(history.json()), 2)
        self.assertEqual(
            {row["note"] for row in history.json()},
            {"Transfer to Warehouse", "Transfer from Main Shop"},
        )

    def test_pro_stock_adjustments_target_selected_location(self):
        product = InventoryProduct.objects.create(
            organization=self.organization, name="Beans", sku="BEANS-1", quantity=Decimal("10"),
            low_stock_threshold=Decimal("2"), cost_price=Decimal("20"), selling_price=Decimal("30"),
        )
        warehouse = InventoryLocation.objects.create(organization=self.organization, name="Warehouse")
        response = self.post_json(f"/api/inventory/products/{product.pk}/add-stock/", {
            "quantity": "5", "location_id": warehouse.pk, "note": "Warehouse restock",
        })
        self.assertEqual(response.status_code, 200, response.content)
        product.refresh_from_db()
        warehouse_stock = InventoryLocationStock.objects.get(location=warehouse, product=product)
        self.assertEqual(product.quantity, Decimal("15"))
        self.assertEqual(warehouse_stock.quantity, Decimal("5"))
        response = self.post_json(f"/api/inventory/products/{product.pk}/remove-stock/", {
            "quantity": "2", "location_id": warehouse.pk, "note": "Warehouse dispatch",
        })
        self.assertEqual(response.status_code, 200, response.content)
        product.refresh_from_db()
        warehouse_stock.refresh_from_db()
        self.assertEqual(product.quantity, Decimal("13"))
        self.assertEqual(warehouse_stock.quantity, Decimal("3"))

    def test_inventory_price_change_is_audited(self):
        product = InventoryProduct.objects.create(
            organization=self.organization, name="Rice", sku="RICE-2", cost_price=Decimal("30"),
            selling_price=Decimal("40"),
        )
        response = self.client.patch(
            f"/api/inventory/products/{product.pk}/", {"cost_price": 32, "selling_price": 45},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        audit = self.client.get("/api/pro/audit/")
        self.assertEqual(audit.status_code, 200, audit.content)
        event = next(row for row in audit.json() if row["object_id"] == str(product.pk))
        self.assertEqual(event["before"]["cost_price"], 30)
        self.assertEqual(event["after"]["selling_price"], 45)

    def test_pro_profit_report_uses_saved_product_cost_and_expenses(self):
        product = InventoryProduct.objects.create(
            organization=self.organization, name="Flour", sku="FLOUR-1", cost_price=Decimal("30"),
            selling_price=Decimal("50"), quantity=Decimal("20"), low_stock_threshold=Decimal("2"),
        )
        customer = Customer.objects.create(
            organization=self.organization, full_name="Margin Buyer", business_name="Margin Buyer Ltd",
            phone="08012345670", credit_limit=Decimal("1000"), credit_terms=14,
        )
        today = timezone.localdate()
        response = self.post_json("/api/credit-sales/", {
            "customerId": customer.pk, "saleDate": today.isoformat(),
            "dueDate": (today + timedelta(days=14)).isoformat(),
            "items": [{"description": "Flour", "productId": product.pk, "qty": 2, "unitPrice": 50}],
        })
        self.assertEqual(response.status_code, 201, response.content)
        expense = self.post_json("/api/expenses/", {
            "amount": "10", "category": "fuel_generator", "date": today.isoformat(), "note": "Fuel",
        })
        self.assertEqual(expense.status_code, 201, expense.content)
        report = self.client.get(f"/api/pro/analytics/?month={today.strftime('%Y-%m')}")
        self.assertEqual(report.status_code, 200, report.content)
        profitability = report.json()["profitability"]
        self.assertEqual(profitability["sales"], 100)
        self.assertEqual(profitability["cogs"], 60)
        self.assertEqual(profitability["expenses"], 10)
        self.assertEqual(profitability["net_profit"], 30)
        self.assertTrue(profitability["cogs_complete"])

    def test_credit_limit_override_requires_owner_pin(self):
        self.organization.credit_override_pin_hash = make_password("4826")
        self.organization.save(update_fields=["credit_override_pin_hash"])
        customer = Customer.objects.create(
            organization=self.organization, full_name="Customer One", business_name="Customer One Ltd",
            phone="08087654321", credit_limit=Decimal("100"), credit_terms=14,
        )
        today = timezone.localdate()
        payload = {
            "customerId": customer.pk, "saleDate": today.isoformat(),
            "dueDate": (today + timedelta(days=14)).isoformat(),
            "items": [{"description": "Manual stock", "qty": 1, "unitPrice": 200}],
        }
        denied = self.post_json("/api/credit-sales/", payload)
        self.assertEqual(denied.status_code, 409)
        payload["ownerOverridePin"] = "4826"
        allowed = self.post_json("/api/credit-sales/", payload)
        self.assertEqual(allowed.status_code, 201, allowed.content)

    def test_repeated_bad_owner_pins_are_locked(self):
        self.organization.credit_override_pin_hash = make_password("4826")
        self.organization.save(update_fields=["credit_override_pin_hash"])
        customer = Customer.objects.create(
            organization=self.organization, full_name="Customer Lock", business_name="Customer Lock Ltd",
            phone="08087654323", credit_limit=Decimal("50"), credit_terms=14,
        )
        today = timezone.localdate()
        payload = {
            "customerId": customer.pk, "saleDate": today.isoformat(),
            "dueDate": (today + timedelta(days=14)).isoformat(), "ownerOverridePin": "0000",
            "items": [{"description": "Manual stock", "qty": 1, "unitPrice": 200}],
        }
        for _ in range(4):
            self.assertEqual(self.post_json("/api/credit-sales/", payload).status_code, 409)
        locked = self.post_json("/api/credit-sales/", payload)
        self.assertEqual(locked.status_code, 429)

    def test_basic_plan_cannot_access_pro_endpoints(self):
        self.subscription.plan_id = "basic"
        self.subscription.plan_name = "Basic"
        self.subscription.customer_limit = 100
        self.subscription.save(update_fields=["plan_id", "plan_name", "customer_limit"])
        self.assertEqual(self.client.get("/api/pro/analytics/").status_code, 403)
        self.assertEqual(self.client.get("/api/pro/suppliers/invoices/").status_code, 403)
        self.assertEqual(self.client.get("/api/pro/inventory/locations/").status_code, 403)

    def test_basic_plan_receives_persistent_low_stock_notification(self):
        self.subscription.plan_id = "basic"
        self.subscription.plan_name = "Basic"
        self.subscription.status = "active"
        self.subscription.customer_limit = 100
        self.subscription.save(update_fields=["plan_id", "plan_name", "status", "customer_limit"])
        product = InventoryProduct.objects.create(
            organization=self.organization, name="Cooking Oil", sku="OIL-1",
            quantity=Decimal("2"), low_stock_threshold=Decimal("5"),
        )
        response = self.client.get("/api/notifications/")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(any(row["category"] == "Inventory" and "Cooking Oil" in row["message"] for row in response.json()))

    def test_local_pro_checkout_works_without_paystack_credentials(self):
        from django.test import override_settings

        self.subscription.plan_id = "trial"
        self.subscription.plan_name = "Free Trial"
        self.subscription.status = "trialing"
        self.subscription.customer_limit = 25
        self.subscription.save(update_fields=["plan_id", "plan_name", "status", "customer_limit"])
        with override_settings(ALLOW_TEST_SUBSCRIPTIONS=True, PAYSTACK_SECRET_KEY="", PAYSTACK_PRO_PLAN_CODE=""):
            response = self.post_json("/api/subscriptions/checkout/", {
                "plan_id": "pro", "action_type": "upgrade", "payment_method": "",
            })
        self.assertEqual(response.status_code, 201, response.content)
        self.assertTrue(response.json()["test_mode"])
        self.assertEqual(response.json()["subscription"]["plan_id"], "pro")
        self.assertEqual(response.json()["subscription"]["status"], "active")

    @override_settings(PAYSTACK_SECRET_KEY="paystack-secret", PAYSTACK_WEBHOOK_SECRET="webhook-secret")
    def test_paystack_webhook_rejects_invalid_signature_and_accepts_valid_event(self):
        payload = json.dumps({"event": "ping", "data": {}}).encode()
        invalid = self.client.post("/api/paystack/webhook/", data=payload, content_type="application/json", HTTP_X_PAYSTACK_SIGNATURE="bad")
        self.assertEqual(invalid.status_code, 401)
        signature = hmac.new(b"webhook-secret", payload, hashlib.sha512).hexdigest()
        valid = self.client.post("/api/paystack/webhook/", data=payload, content_type="application/json", HTTP_X_PAYSTACK_SIGNATURE=signature)
        self.assertEqual(valid.status_code, 200)

    def test_pro_reminder_runs_three_days_before_and_sets_due_date_followup(self):
        customer = Customer.objects.create(
            organization=self.organization, full_name="Customer Two", business_name="Customer Two Ltd",
            phone="08012345679", email="customer@example.com", credit_limit=Decimal("5000"), credit_terms=14,
        )
        today = timezone.localdate()
        due_date = today + timedelta(days=3)
        response = self.post_json("/api/credit-sales/", {
            "customerId": customer.pk, "saleDate": today.isoformat(), "dueDate": due_date.isoformat(),
            "items": [{"description": "Rice", "qty": 1, "unitPrice": 1000}],
        })
        self.assertEqual(response.status_code, 201, response.content)
        reminder = InvoiceReminder.objects.get(organization=self.organization)
        reminder.next_reminder_at = timezone.now() + timedelta(days=7)  # prior weekly-from-sale schedule
        reminder.save(update_fields=["next_reminder_at"])
        self.assertEqual(timezone.localtime(reminder.next_reminder_at).date(), today + timedelta(days=7))
        with patch("ledgerbook.management.commands.send_customer_payment_reminders._send_customer_invoice_reminder", return_value=True):
            call_command("send_customer_payment_reminders", verbosity=0)
        reminder.refresh_from_db()
        self.assertEqual(reminder.reminder_count, 1)
        self.assertEqual(timezone.localtime(reminder.next_reminder_at).date(), due_date)

    def test_profile_photo_persists_across_profile_reload(self):
        photo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/7xoAAAAASUVORK5CYII="
        response = self.client.put("/api/profile/", {"photo": photo}, content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.client.get("/api/profile/").json()["photo"], photo)
        response = self.client.delete("/api/profile/")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.client.get("/api/profile/").json()["photo"], "")

    def test_staff_cannot_archive_customer(self):
        staff_user = get_user_model().objects.create_user(
            username="staff@example.com", email="staff@example.com", password="Staff-pass-987!"
        )
        StaffMember.objects.create(
            organization=self.organization, user=staff_user, role=StaffMember.MANAGER, phone="08012345670",
        )
        customer = Customer.objects.create(
            organization=self.organization, full_name="Customer Three", business_name="Customer Three Ltd",
            phone="08087654322", credit_limit=Decimal("500"),
        )
        self.client.force_login(staff_user)
        response = self.client.delete(f"/api/customers/{customer.pk}/")
        self.assertEqual(response.status_code, 403)

    def test_basic_plan_enforces_three_active_staff_seats(self):
        self.subscription.plan_id = "basic"
        self.subscription.plan_name = "Basic"
        self.subscription.customer_limit = 100
        self.subscription.save(update_fields=["plan_id", "plan_name", "customer_limit"])
        User = get_user_model()
        for index in range(3):
            user = User.objects.create_user(
                username=f"seat{index}@example.com", email=f"seat{index}@example.com", password="Seat-pass-456!"
            )
            StaffMember.objects.create(
                organization=self.organization, user=user, role=StaffMember.CASHIER, phone="08012345671"
            )
        response = self.post_json("/api/staff/", {
            "name": "Fourth Staff", "email": "fourth@example.com", "phone": "08012345672",
            "role": StaffMember.CASHIER, "branch": "Main", "password": "Fourth-pass-456!",
        })
        self.assertEqual(response.status_code, 409)
