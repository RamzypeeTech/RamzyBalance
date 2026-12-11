"""Superuser-only platform operations for subscription and merchant records."""

from datetime import timedelta
from decimal import Decimal

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.db.models import Count, Q, Sum
from django.http import HttpResponseForbidden
from django.shortcuts import get_object_or_404, redirect, render
from django.utils import timezone
from django.views.decorators.http import require_POST

from .models import Customer, LedgerEntry, Organization, OrganizationNotification, OrganizationSubscription, SubscriptionBillingRecord


def admin_dashboard_callback(request, context):
    """Supply platform-wide KPIs to the Unfold admin home page."""
    if not request.user.is_superuser:
        return context
    today = timezone.localdate()
    context.update({
        "rb_total_businesses": Organization.objects.count(),
        "rb_active_paid": OrganizationSubscription.objects.filter(
            organization__is_active=True, plan_id__in=("basic", "pro"), status="active"
        ).filter(Q(expires_at__isnull=True) | Q(expires_at__gte=today)).count(),
        "rb_active_trials": OrganizationSubscription.objects.filter(
            organization__is_active=True, status="trialing"
        ).filter(Q(trial_expires_at__isnull=True) | Q(trial_expires_at__gte=today)).count(),
        "rb_pending_count": SubscriptionBillingRecord.objects.filter(status="Pending").count(),
        "rb_revenue": SubscriptionBillingRecord.objects.filter(status="Successful").aggregate(total=Sum("amount"))["total"] or Decimal("0"),
        "rb_pending_payments": SubscriptionBillingRecord.objects.filter(status="Pending").select_related("organization").order_by("created_at")[:8],
    })
    return context


def _require_platform_owner(request):
    return request.user.is_authenticated and request.user.is_superuser


def _owner_redirect():
    return redirect("owner-control")


def approve_payment_record(record_id, actor):
    """Approve a pending subscription request using the same guarded transaction everywhere."""
    today = timezone.localdate()
    with transaction.atomic():
        record = get_object_or_404(
            SubscriptionBillingRecord.objects.select_for_update().select_related("organization"), pk=record_id
        )
        if record.status != "Pending":
            raise ValueError("This billing request has already been reviewed.")
        plan_details = {"basic": ("Basic", Decimal("7000"), 100), "pro": ("Pro", Decimal("15000"), None)}
        plan = plan_details.get(record.plan_id)
        if plan is None:
            raise ValueError("This request does not contain a supported paid plan.")
        plan_name, price, customer_limit = plan
        if record.amount != price or record.currency != "NGN":
            raise ValueError("The requested amount does not match the selected plan price.")
        organization = Organization.objects.select_for_update().get(pk=record.organization_id)
        subscription = OrganizationSubscription.objects.select_for_update().filter(organization=organization).first()
        if subscription is None:
            subscription = OrganizationSubscription(organization=organization)
        expiry = max(today, subscription.expires_at or today) + timedelta(days=30)
        subscription.plan_id, subscription.plan_name, subscription.status = record.plan_id, f"{plan_name} Plan", "active"
        subscription.price, subscription.currency = price, record.currency
        subscription.billing_interval, subscription.customer_limit = "monthly", customer_limit
        subscription.starts_at = subscription.starts_at or today
        subscription.expires_at = subscription.next_billing_date = expiry
        subscription.payment_status, subscription.payment_method, subscription.auto_renew = "paid", record.method[:160], False
        subscription.save()
        record.status, record.reviewed_at, record.reviewed_by = "Successful", timezone.now(), actor
        record.date, record.period = today, f"{today.isoformat()} – {expiry.isoformat()}"
        if not record.invoice_no:
            record.invoice_no = f"RB-{record.pk:08d}"
        record.save(update_fields=("status", "reviewed_at", "reviewed_by", "date", "period", "invoice_no"))
        OrganizationNotification.objects.get_or_create(
            organization=organization, reference_key=f"billing-review:{record.pk}",
            defaults={"type": "success", "category": "Subscription & Billing", "title": "Subscription payment approved",
                      "message": f"Your {subscription.plan_name} request was approved through {expiry.isoformat()}."},
        )
    return organization, subscription, expiry


@login_required
def owner_control_panel(request):
    if not _require_platform_owner(request):
        return HttpResponseForbidden("Platform owner access is required.")

    organizations = Organization.objects.select_related("owner").prefetch_related("subscription").annotate(
        customer_count=Count("customers", distinct=True),
    )
    query = request.GET.get("q", "").strip()[:120]
    status_filter = request.GET.get("status", "").strip()
    plan_filter = request.GET.get("plan", "").strip()
    if query:
        organizations = organizations.filter(
            Q(name__icontains=query) | Q(email__icontains=query) | Q(phone__icontains=query)
            | Q(owner__email__icontains=query) | Q(owner__username__icontains=query)
        )
    if status_filter == "active":
        organizations = organizations.filter(is_active=True)
    elif status_filter == "suspended":
        organizations = organizations.filter(is_active=False)
    elif status_filter == "trial":
        organizations = organizations.filter(subscription__status="trialing")
    elif status_filter == "expired":
        organizations = organizations.filter(subscription__status__in=("expired", "cancelled"))
    if plan_filter in {"trial", "basic", "pro"}:
        organizations = organizations.filter(subscription__plan_id=plan_filter)

    all_orgs = Organization.objects.all()
    active_paid = OrganizationSubscription.objects.filter(
        organization__is_active=True, plan_id__in=("basic", "pro"), status="active"
    ).filter(Q(expires_at__isnull=True) | Q(expires_at__gte=timezone.localdate())).count()
    active_trials = OrganizationSubscription.objects.filter(
        organization__is_active=True, status="trialing"
    ).filter(Q(trial_expires_at__isnull=True) | Q(trial_expires_at__gte=timezone.localdate())).count()
    pending_count = SubscriptionBillingRecord.objects.filter(status="Pending").count()
    confirmed_revenue = SubscriptionBillingRecord.objects.filter(status="Successful").aggregate(
        total=Sum("amount")
    )["total"] or Decimal("0")

    pending_payments = SubscriptionBillingRecord.objects.filter(status="Pending").select_related(
        "organization", "organization__owner"
    ).order_by("created_at", "pk")[:100]

    from django.core.paginator import Paginator
    page_obj = Paginator(organizations.order_by("-created_at", "-pk"), 25).get_page(request.GET.get("page"))
    for business in page_obj.object_list:
        try:
            business.control_subscription = business.subscription
        except OrganizationSubscription.DoesNotExist:
            business.control_subscription = None
    return render(request, "owner/control_panel.html", {
        "total_businesses": all_orgs.count(),
        "active_paid": active_paid,
        "active_trials": active_trials,
        "pending_count": pending_count,
        "confirmed_revenue": confirmed_revenue,
        "pending_payments": pending_payments,
        "page_obj": page_obj,
        "businesses": page_obj.object_list,
        "q": query,
        "status_filter": status_filter,
        "plan_filter": plan_filter,
        "today": timezone.localdate(),
    })


@login_required
def platform_debtors(request):
    """Show every onboarded business and its currently owing customers."""
    if not request.user.is_superuser:
        return HttpResponseForbidden("Platform owner access is required.")

    organizations = list(Organization.objects.filter(onboarding_complete=True).select_related("owner").order_by("name", "pk"))
    organization_ids = {organization.pk for organization in organizations}
    customers = list(
        Customer.objects.filter(organization_id__in=organization_ids)
        .select_related("organization", "organization__owner")
        .order_by("business_name", "pk")
    )
    customer_by_id = {customer.pk: customer for customer in customers}
    balances = {customer.pk: Decimal("0") for customer in customers}
    last_transactions = {}
    invoice_rows = {}
    payments_by_invoice = {}

    entries = LedgerEntry.objects.filter(
        organization_id__in=organization_ids, status="Posted"
    ).select_related("customer").order_by("posted_at", "pk")
    for entry in entries:
        balances[entry.customer_id] = balances.get(entry.customer_id, Decimal("0")) + entry.debit - entry.credit
        last_transactions[entry.customer_id] = entry.posted_at
        if entry.entry_type == LedgerEntry.SALE:
            details = entry.details if isinstance(entry.details, dict) else {}
            invoice = details.get("invoice", {}) if isinstance(details.get("invoice", {}), dict) else {}
            invoice_id = str(invoice.get("id", ""))
            if invoice_id:
                invoice_rows[invoice_id] = {
                    "customer_id": entry.customer_id,
                    "due_date": entry.due_date,
                    "amount": entry.debit,
                }
        elif entry.entry_type in (LedgerEntry.PAYMENT, LedgerEntry.ADJUSTMENT):
            details = entry.details if isinstance(entry.details, dict) else {}
            allocations = details.get("allocations", [])
            if isinstance(allocations, list):
                for allocation in allocations:
                    if isinstance(allocation, dict) and allocation.get("invoiceId"):
                        key = str(allocation["invoiceId"])
                        payments_by_invoice[key] = payments_by_invoice.get(key, Decimal("0")) + Decimal(str(allocation.get("amount", 0)))

    due_dates = {}
    for invoice_id, invoice in invoice_rows.items():
        remaining = max(Decimal("0"), invoice["amount"] - payments_by_invoice.get(invoice_id, Decimal("0")))
        if remaining and invoice["due_date"]:
            current = due_dates.get(invoice["customer_id"])
            if current is None or invoice["due_date"] < current:
                due_dates[invoice["customer_id"]] = invoice["due_date"]

    query = request.GET.get("q", "").strip().lower()[:120]
    organization_filter = request.GET.get("organization", "").strip()
    owing_only = request.GET.get("owing", "1") != "0"
    grouped = []
    for organization in organizations:
        if organization_filter and str(organization.pk) != organization_filter:
            continue
        organization_customers = []
        for customer in customers:
            if customer.organization_id != organization.pk:
                continue
            amount = max(Decimal("0"), balances.get(customer.pk, Decimal("0")))
            owner_name = organization.owner.get_full_name() or organization.owner.email or organization.owner.username
            searchable = " ".join((customer.full_name, customer.business_name, customer.phone, customer.email, organization.name, owner_name)).lower()
            if query and query not in searchable:
                continue
            if amount <= 0:
                if not owing_only and not query:
                    organization_customers.append({"customer": customer, "amount": amount, "last_transaction": last_transactions.get(customer.pk), "due_date": due_dates.get(customer.pk)})
                continue
            organization_customers.append({"customer": customer, "amount": amount, "last_transaction": last_transactions.get(customer.pk), "due_date": due_dates.get(customer.pk)})
        if owing_only:
            organization_customers = [row for row in organization_customers if row["amount"] > 0]
        organization_customers.sort(key=lambda row: (-row["amount"], row["customer"].business_name.lower()))
        if organization_customers or (not owing_only and not query):
            subtotal = sum((row["amount"] for row in organization_customers), Decimal("0"))
            grouped.append({"organization": organization, "owner_name": organization.owner.get_full_name() or organization.owner.email or organization.owner.username, "customers": organization_customers, "owing_count": sum(row["amount"] > 0 for row in organization_customers), "subtotal": subtotal})

    owing_groups = [group for group in grouped if group["owing_count"]]
    for group in grouped:
        group["subtotal_display"] = f"{group['subtotal']:,.2f}"
        for row in group["customers"]:
            row["amount_display"] = f"{row['amount']:,.2f}"
    summary = {
        "businesses": len(organizations),
        "businesses_with_owing": len(owing_groups),
        "owing_customers": sum(group["owing_count"] for group in owing_groups),
        "total_owed": sum((group["subtotal"] for group in owing_groups), Decimal("0")),
    }
    summary["total_owed_display"] = f"{summary['total_owed']:,.2f}"
    return render(request, "owner/platform_debtors.html", {
        "groups": grouped,
        "organizations": organizations,
        "summary": summary,
        "q": request.GET.get("q", ""),
        "organization_filter": organization_filter,
        "owing_only": owing_only,
    })


@login_required
@require_POST
def approve_payment(request, record_id):
    if not _require_platform_owner(request):
        return HttpResponseForbidden("Platform owner access is required.")
    try:
        organization, subscription, expiry = approve_payment_record(record_id, request.user)
    except ValueError as exc:
        messages.error(request, str(exc))
        return _owner_redirect()
    messages.success(request, f"Approved {organization.name}'s {plan_name} subscription through {expiry}.")
    return _owner_redirect()


@login_required
@require_POST
def reject_payment(request, record_id):
    if not _require_platform_owner(request):
        return HttpResponseForbidden("Platform owner access is required.")
    rejection_note = request.POST.get("rejection_note", "").strip()[:500]
    with transaction.atomic():
        record = get_object_or_404(
            SubscriptionBillingRecord.objects.select_for_update().select_related("organization"), pk=record_id
        )
        if record.status != "Pending":
            messages.error(request, "This billing request has already been reviewed.")
            return _owner_redirect()
        record.status = "Rejected"
        record.rejection_note = rejection_note
        record.reviewed_at = timezone.now()
        record.reviewed_by = request.user
        record.save(update_fields=("status", "rejection_note", "reviewed_at", "reviewed_by"))
        OrganizationNotification.objects.get_or_create(
            organization=record.organization,
            reference_key=f"billing-review:{record.pk}",
            defaults={
                "type": "warning", "category": "Subscription & Billing",
                "title": "Subscription payment needs attention",
                "message": rejection_note or "Your subscription request was not approved. Please contact support.",
            },
        )
    messages.success(request, f"Rejected billing request {record.reference}.")
    return _owner_redirect()


@login_required
@require_POST
def toggle_business_status(request, organization_id):
    if not _require_platform_owner(request):
        return HttpResponseForbidden("Platform owner access is required.")
    with transaction.atomic():
        organization = get_object_or_404(Organization.objects.select_for_update(), pk=organization_id)
        organization.is_active = not organization.is_active
        organization.save(update_fields=("is_active", "updated_at"))
    state = "activated" if organization.is_active else "suspended"
    messages.success(request, f"{organization.name} was {state}.")
    return _owner_redirect()


@login_required
@require_POST
def extend_subscription(request, organization_id):
    if not _require_platform_owner(request):
        return HttpResponseForbidden("Platform owner access is required.")
    try:
        days = int(request.POST.get("days", "30"))
    except (TypeError, ValueError):
        days = 0
    if days not in {7, 30}:
        messages.error(request, "Choose either 7 or 30 days to extend.")
        return _owner_redirect()
    today = timezone.localdate()
    with transaction.atomic():
        organization = get_object_or_404(Organization.objects.select_for_update(), pk=organization_id)
        subscription = OrganizationSubscription.objects.select_for_update().filter(organization=organization).first()
        if subscription is None:
            subscription = OrganizationSubscription(organization=organization)
        expiry = max(today, subscription.expires_at or today) + timedelta(days=days)
        subscription.expires_at = expiry
        subscription.next_billing_date = expiry
        if subscription.plan_id == "trial":
            subscription.status = "trialing"
            subscription.trial_expires_at = expiry
        else:
            subscription.status = "active"
        subscription.save()
    messages.success(request, f"Extended {organization.name}'s {subscription.plan_name} through {expiry}.")
    return _owner_redirect()
