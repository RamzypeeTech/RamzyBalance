from django.conf import settings
from django.db import models
from django.utils import timezone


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
    app_settings = models.JSONField(default=dict, blank=True)
    onboarding_complete = models.BooleanField(default=False)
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
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("user__first_name", "user__last_name", "id")
        constraints = [models.UniqueConstraint(fields=("organization", "user"), name="unique_org_staff_user")]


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
