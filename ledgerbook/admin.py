from django.contrib import admin, messages
from django.db import transaction
from unfold.admin import ModelAdmin

from .models import (
    Customer, Expense, InventoryProduct, InvoiceReminder, LedgerEntry, Organization,
    OrganizationNotification, OrganizationSubscription, StaffMember, StockMovement,
    SubscriptionBillingRecord,
)
from .owner_control import approve_payment_record


class PlatformModelAdmin(ModelAdmin):
    """Expose platform records to the superuser account only."""

    def has_module_permission(self, request):
        return bool(request.user.is_active and request.user.is_superuser)

    def has_view_permission(self, request, obj=None):
        return bool(request.user.is_active and request.user.is_superuser)

    def has_add_permission(self, request):
        return bool(request.user.is_active and request.user.is_superuser)

    def has_change_permission(self, request, obj=None):
        return bool(request.user.is_active and request.user.is_superuser)

    def has_delete_permission(self, request, obj=None):
        return bool(request.user.is_active and request.user.is_superuser)


@admin.register(Organization)
class OrganizationAdmin(PlatformModelAdmin):
    list_display = ("name", "owner", "email", "phone", "onboarding_complete", "is_active", "created_at")
    list_filter = ("onboarding_complete", "is_active", "country", "currency")
    search_fields = ("name", "email", "phone", "owner__username", "owner__email")
    readonly_fields = ("created_at", "updated_at")


@admin.register(Expense)
class ExpenseAdmin(PlatformModelAdmin):
    list_display = ("organization", "expense_date", "category", "amount", "is_void", "created_by")
    list_filter = ("organization", "category", "is_void", "expense_date")
    search_fields = ("organization__name", "note")
    readonly_fields = ("created_at", "updated_at", "voided_at", "voided_by")


@admin.register(OrganizationSubscription)
class OrganizationSubscriptionAdmin(PlatformModelAdmin):
    list_display = ("organization", "plan_name", "status", "price", "expires_at", "updated_at")
    list_filter = ("plan_id", "status", "billing_interval")
    search_fields = ("organization__name", "organization__email")
    readonly_fields = ("updated_at",)


@admin.action(description="Approve selected pending subscriptions", permissions=["change"])
def approve_pending_subscriptions(modeladmin, request, queryset):
    if not request.user.is_superuser:
        modeladmin.message_user(request, "Platform owner access is required.", messages.ERROR)
        return
    approved = 0
    for record_id in queryset.filter(status="Pending").values_list("pk", flat=True):
        try:
            with transaction.atomic():
                approve_payment_record(record_id, request.user)
            approved += 1
        except ValueError as exc:
            modeladmin.message_user(request, f"Request {record_id}: {exc}", messages.WARNING)
    if approved:
        modeladmin.message_user(request, f"Approved {approved} subscription payment(s).", messages.SUCCESS)


@admin.register(SubscriptionBillingRecord)
class SubscriptionBillingRecordAdmin(PlatformModelAdmin):
    actions = (approve_pending_subscriptions,)
    list_display = ("organization", "reference", "plan_name", "amount", "status", "date", "reviewed_by")
    list_filter = ("status", "plan_id", "method", "date")
    search_fields = ("organization__name", "reference", "invoice_no")
    readonly_fields = ("created_at", "reviewed_at", "reviewed_by")


@admin.register(Customer)
class CustomerAdmin(PlatformModelAdmin):
    list_display = ("business_name", "organization", "full_name", "phone", "email", "is_active", "is_suspended", "created_at")
    list_filter = ("organization", "is_active", "is_suspended")
    search_fields = ("business_name", "full_name", "email", "phone", "organization__name")


@admin.register(LedgerEntry)
class LedgerEntryAdmin(PlatformModelAdmin):
    list_display = ("reference", "organization", "customer", "entry_type", "debit", "credit", "posted_at", "status")
    list_filter = ("organization", "entry_type", "status", "posted_at")
    search_fields = ("reference", "description", "customer__business_name", "organization__name")
    readonly_fields = ("organization", "customer", "reference", "entry_type", "debit", "credit", "posted_at")


@admin.register(InventoryProduct)
class InventoryProductAdmin(PlatformModelAdmin):
    list_display = ("name", "organization", "sku", "category", "quantity", "selling_price", "is_active")
    list_filter = ("organization", "category", "is_active")
    search_fields = ("name", "sku", "supplier", "organization__name")


@admin.register(StaffMember)
class StaffMemberAdmin(PlatformModelAdmin):
    list_display = ("user", "organization", "role", "phone", "branch", "is_active")
    list_filter = ("organization", "role", "is_active")
    search_fields = ("user__email", "user__first_name", "user__last_name", "organization__name")


@admin.register(OrganizationNotification)
class OrganizationNotificationAdmin(PlatformModelAdmin):
    list_display = ("title", "organization", "category", "type", "is_read", "created_at")
    list_filter = ("organization", "category", "type", "is_read", "created_at")
    search_fields = ("title", "message", "organization__name")


@admin.register(InvoiceReminder)
class InvoiceReminderAdmin(PlatformModelAdmin):
    list_display = ("invoice_id", "organization", "customer", "owing_since", "next_reminder_at", "reminder_count", "is_active")
    list_filter = ("organization", "is_active", "next_reminder_at")
    search_fields = ("invoice_id", "customer__business_name", "organization__name")


@admin.register(StockMovement)
class StockMovementAdmin(PlatformModelAdmin):
    list_display = ("product", "organization", "movement_type", "quantity", "actor_name", "created_at")
    list_filter = ("organization", "movement_type", "created_at")
    search_fields = ("product__name", "actor_name", "note", "organization__name")
