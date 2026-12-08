from django.conf import settings
from django.db import models
from django.utils import timezone


class UserProfile(models.Model):
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="profile")
    photo_data = models.TextField(blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Profile for {self.user}"


class Organization(models.Model):
    """A merchant workspace created during registration and completed in onboarding."""

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="owned_organizations",
    )
    name = models.CharField(max_length=200)
    email = models.EmailField(max_length=254)
    phone = models.CharField(max_length=32)
    business_type = models.CharField(max_length=120, blank=True)
    business_type_other = models.CharField(max_length=120, blank=True)
    address = models.CharField(max_length=300, blank=True)
    country = models.CharField(max_length=80, blank=True)
    currency = models.CharField(max_length=3, blank=True, default="NGN")
    default_credit_terms = models.PositiveSmallIntegerField(default=14)
    owner_role = models.CharField(max_length=120, blank=True, default="Managing Director")
    tax_id = models.CharField(max_length=80, blank=True)
    logo_data = models.TextField(blank=True)
    credit_override_pin_hash = models.CharField(max_length=256, blank=True)
    credit_override_pin_failed_attempts = models.PositiveSmallIntegerField(default=0)
    credit_override_pin_locked_until = models.DateTimeField(blank=True, null=True)
    app_settings = models.JSONField(default=dict, blank=True)
    onboarding_complete = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    terms_accepted_at = models.DateTimeField(blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at",)

    def __str__(self):
        return self.name


class Customer(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="customers")
    business_name = models.CharField(max_length=200)
    full_name = models.CharField(max_length=150)
    phone = models.CharField(max_length=32, blank=True)
    email = models.EmailField(blank=True)
    address = models.CharField(max_length=300, blank=True)
    notes = models.CharField(max_length=1000, blank=True)
    credit_terms = models.PositiveSmallIntegerField(default=14)
    credit_limit = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    is_suspended = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("business_name", "id")
        indexes = [models.Index(fields=("organization", "is_active"))]

    def __str__(self):
        return self.business_name


class LedgerEntry(models.Model):
    SALE = "credit_sale"
    PAYMENT = "payment"
    ADJUSTMENT = "adjustment"
    ENTRY_TYPES = [(SALE, "Credit Sale"), (PAYMENT, "Payment"), (ADJUSTMENT, "Adjustment")]
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="ledger_entries")
    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="ledger_entries")
    reference = models.CharField(max_length=40)
    entry_type = models.CharField(max_length=20, choices=ENTRY_TYPES)
    description = models.CharField(max_length=300, blank=True)
    details = models.JSONField(default=dict, blank=True)
    debit = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    credit = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    due_date = models.DateField(null=True, blank=True)
    posted_at = models.DateTimeField(default=timezone.now)
    status = models.CharField(max_length=30, default="Posted")

    class Meta:
        ordering = ("-posted_at", "-id")
        indexes = [models.Index(fields=("organization", "posted_at")), models.Index(fields=("customer", "posted_at"))]
        constraints = [
            models.UniqueConstraint(fields=("organization", "reference"), name="unique_ledger_reference_per_org"),
            models.CheckConstraint(condition=models.Q(debit__gte=0, credit__gte=0), name="ledger_amounts_nonnegative"),
            models.CheckConstraint(condition=~(models.Q(debit__gt=0) & models.Q(credit__gt=0)), name="ledger_one_sided_entry"),
        ]

    def __str__(self):
        return f"{self.reference} — {self.customer.business_name}"


class Expense(models.Model):
    CATEGORY_CHOICES = [
        ("stock_restock", "Stock / Inventory Restock"),
        ("transport_delivery", "Transport & Waybill / Delivery"),
        ("fuel_generator", "Fuel / Diesel / Generator"),
        ("staff_wages", "Staff Salaries & Wages"),
        ("rent_levies", "Shop Rent & Market Levies"),
        ("utilities_misc", "Utilities & Miscellaneous"),
    ]

    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="expenses")
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    category = models.CharField(max_length=32, choices=CATEGORY_CHOICES)
    expense_date = models.DateField()
    note = models.CharField(max_length=300, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
        related_name="recorded_business_expenses",
    )
    is_void = models.BooleanField(default=False)
    voided_at = models.DateTimeField(null=True, blank=True)
    voided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
        related_name="voided_business_expenses",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-expense_date", "-id")
        indexes = [
            models.Index(fields=("organization", "expense_date"), name="expense_org_date_idx"),
            models.Index(fields=("organization", "is_void", "expense_date"), name="expense_org_void_idx"),
        ]

    def __str__(self):
        return f"{self.get_category_display()} — {self.amount}"


class InventoryProduct(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="inventory_products")
    name = models.CharField(max_length=200)
    sku = models.CharField(max_length=80, blank=True)
    category = models.CharField(max_length=120, default="General Goods")
    supplier = models.CharField(max_length=200, blank=True)
    description = models.CharField(max_length=500, blank=True)
    selling_price = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    cost_price = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    quantity = models.DecimalField(max_digits=14, decimal_places=3, default=0)
    low_stock_threshold = models.DecimalField(max_digits=14, decimal_places=3, default=0)
    unit = models.CharField(max_length=40, default="units")
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(default=timezone.now, editable=False)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("name", "id")
        indexes = [models.Index(fields=("organization", "is_active"))]

    def __str__(self):
        return self.name


class StockMovement(models.Model):
    product = models.ForeignKey(InventoryProduct, on_delete=models.PROTECT, related_name="stock_movements")
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="stock_movements")
    location = models.ForeignKey("InventoryLocation", null=True, blank=True, on_delete=models.SET_NULL, related_name="stock_movements")
    movement_type = models.CharField(max_length=20, choices=[("initial", "Initial Stock"), ("add", "Stock Added"), ("remove", "Stock Removed")])
    quantity = models.DecimalField(max_digits=14, decimal_places=3)
    previous_quantity = models.DecimalField(max_digits=14, decimal_places=3)
    new_quantity = models.DecimalField(max_digits=14, decimal_places=3)
    note = models.CharField(max_length=300, blank=True)
    actor_name = models.CharField(max_length=150, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "-id")


class StaffMember(models.Model):
    """A login account scoped to one merchant organization."""
    OWNER = "Owner / Administrator"
    MANAGER = "Sales Manager"
    CASHIER = "Cashier / Sales Representative"
    ROLE_CHOICES = [(OWNER, OWNER), (MANAGER, MANAGER), (CASHIER, CASHIER)]

    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="staff_members")
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="staff_membership")
    role = models.CharField(max_length=80, choices=ROLE_CHOICES, default=CASHIER)
    phone = models.CharField(max_length=32)
    branch = models.CharField(max_length=160, blank=True)
    is_active = models.BooleanField(default=True)
    must_change_password = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("user__first_name", "user__last_name", "id")
        constraints = [models.UniqueConstraint(fields=("organization", "user"), name="unique_org_staff_user")]


class PasswordResetOTP(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="password_reset_otps")
    code_hash = models.CharField(max_length=256)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    attempts = models.PositiveSmallIntegerField(default=0)
    is_used = models.BooleanField(default=False)


class RecoveryBackupCode(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="recovery_backup_codes")
    code_hash = models.CharField(max_length=256)
    created_at = models.DateTimeField(auto_now_add=True)
    used_at = models.DateTimeField(null=True, blank=True)


class PaymentReminderLog(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="payment_reminder_logs")
    customer = models.ForeignKey(Customer, on_delete=models.CASCADE, related_name="payment_reminder_logs")
    channel = models.CharField(max_length=20, choices=[("email", "Email"), ("in_app", "In-app")])
    amount_owed = models.DecimalField(max_digits=14, decimal_places=2)
    status = models.CharField(max_length=20, choices=[("sent", "Sent"), ("recorded", "Recorded"), ("failed", "Failed")])
    error_message = models.CharField(max_length=500, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    class Meta:
        indexes = [models.Index(fields=("organization", "customer", "created_at"))]


class OrganizationSubscription(models.Model):
    organization = models.OneToOneField(Organization, on_delete=models.CASCADE, related_name="subscription")
    plan_id = models.CharField(max_length=20, default="trial")
    plan_name = models.CharField(max_length=80, default="Free Trial")
    status = models.CharField(max_length=20, default="trialing")
    price = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    currency = models.CharField(max_length=3, default="NGN")
    billing_interval = models.CharField(max_length=20, default="monthly")
    # NULL means the plan has no customer cap (the Pro tier).
    customer_limit = models.PositiveIntegerField(default=25, null=True, blank=True)
    starts_at = models.DateField(null=True, blank=True)
    expires_at = models.DateField(null=True, blank=True)
    next_billing_date = models.DateField(null=True, blank=True)
    trial_used = models.BooleanField(default=False)
    trial_starts_at = models.DateField(null=True, blank=True)
    trial_expires_at = models.DateField(null=True, blank=True)
    payment_status = models.CharField(max_length=30, default="no_payment_required")
    payment_method = models.CharField(max_length=160, blank=True, default="No Payment Required During 30-Day Trial")
    auto_renew = models.BooleanField(default=False)
    paystack_customer_code = models.CharField(max_length=64, blank=True)
    paystack_subscription_code = models.CharField(max_length=64, blank=True)
    paystack_email_token = models.CharField(max_length=128, blank=True)
    updated_at = models.DateTimeField(auto_now=True)


class SubscriptionBillingRecord(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="billing_records")
    reference = models.CharField(max_length=80)
    invoice_no = models.CharField(max_length=80, blank=True)
    plan_id = models.CharField(max_length=20)
    plan_name = models.CharField(max_length=100)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=3, default="NGN")
    date = models.DateField(default=timezone.localdate)
    method = models.CharField(max_length=160)
    status = models.CharField(max_length=20, default="Pending")
    period = models.CharField(max_length=100, blank=True)
    action_type = models.CharField(max_length=20, default="subscribe")
    reviewed_at = models.DateTimeField(null=True, blank=True)
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL,
        related_name="reviewed_subscription_billing_records",
    )
    rejection_note = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-date", "-id")
        constraints = [models.UniqueConstraint(fields=("organization", "reference"), name="unique_billing_reference_per_org")]


class OrganizationNotification(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="notifications")
    reference_key = models.CharField(max_length=100)
    type = models.CharField(max_length=20, default="info")
    category = models.CharField(max_length=40)
    title = models.CharField(max_length=180)
    message = models.CharField(max_length=1000)
    customer = models.ForeignKey(Customer, null=True, blank=True, on_delete=models.SET_NULL, related_name="notifications")
    is_read = models.BooleanField(default=False)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ("-created_at", "-id")
        constraints = [models.UniqueConstraint(fields=("organization", "reference_key"), name="unique_notification_ref_per_org")]


class InvoiceReminder(models.Model):
    """Tracks recurring customer email reminders and one-time invoice thank-yous."""
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="invoice_reminders")
    customer = models.ForeignKey(Customer, on_delete=models.CASCADE, related_name="invoice_reminders")
    invoice_id = models.CharField(max_length=40)
    owing_since = models.DateTimeField(default=timezone.now)
    next_reminder_at = models.DateTimeField()
    last_reminder_at = models.DateTimeField(null=True, blank=True)
    reminder_count = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    thank_you_sent_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("next_reminder_at", "id")
        constraints = [
            models.UniqueConstraint(fields=("organization", "invoice_id"), name="unique_invoice_reminder_per_org"),
        ]
        indexes = [
            models.Index(fields=("organization", "is_active", "next_reminder_at"), name="invoice_reminder_org_due_idx"),
            models.Index(fields=("customer", "is_active"), name="invoice_reminder_customer_idx"),
        ]


class AuditEvent(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="audit_events")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="business_audit_events")
    action = models.CharField(max_length=40)
    object_type = models.CharField(max_length=60)
    object_id = models.CharField(max_length=80)
    reference = models.CharField(max_length=100, blank=True)
    reason = models.CharField(max_length=500, blank=True)
    before = models.JSONField(null=True, blank=True)
    after = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now, editable=False)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [models.Index(fields=("organization", "created_at"), name="audit_org_created_idx")]


class SupplierInvoice(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="supplier_invoices")
    supplier_name = models.CharField(max_length=200)
    supplier_phone = models.CharField(max_length=32, blank=True)
    supplier_email = models.EmailField(blank=True)
    invoice_number = models.CharField(max_length=80)
    issue_date = models.DateField()
    due_date = models.DateField(null=True, blank=True)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    notes = models.CharField(max_length=500, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="created_supplier_invoices")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-issue_date", "-id")
        constraints = [models.UniqueConstraint(fields=("organization", "invoice_number"), name="unique_supplier_invoice_per_org")]


class SupplierPayment(models.Model):
    invoice = models.ForeignKey(SupplierInvoice, on_delete=models.PROTECT, related_name="payments")
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="supplier_payments")
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    payment_date = models.DateField()
    method = models.CharField(max_length=40, default="Bank Transfer")
    reference = models.CharField(max_length=80, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="created_supplier_payments")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-payment_date", "-id")


class InventoryLocation(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="inventory_locations")
    name = models.CharField(max_length=120)
    address = models.CharField(max_length=300, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("name", "id")
        constraints = [models.UniqueConstraint(fields=("organization", "name"), name="unique_inventory_location_per_org")]


class InventoryLocationStock(models.Model):
    location = models.ForeignKey(InventoryLocation, on_delete=models.CASCADE, related_name="stock_rows")
    product = models.ForeignKey(InventoryProduct, on_delete=models.CASCADE, related_name="location_stocks")
    quantity = models.DecimalField(max_digits=14, decimal_places=3, default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=("location", "product"), name="unique_product_stock_per_location")]


class StockTransfer(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="stock_transfers")
    product = models.ForeignKey(InventoryProduct, on_delete=models.PROTECT, related_name="transfers")
    source = models.ForeignKey(InventoryLocation, on_delete=models.PROTECT, related_name="outgoing_transfers")
    destination = models.ForeignKey(InventoryLocation, on_delete=models.PROTECT, related_name="incoming_transfers")
    quantity = models.DecimalField(max_digits=14, decimal_places=3)
    note = models.CharField(max_length=300, blank=True)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="stock_transfers")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-created_at", "-id")
