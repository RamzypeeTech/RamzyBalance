import binascii
import base64
import json
import logging
import re
import secrets
from datetime import date, datetime, timedelta
from decimal import Decimal

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login as auth_login, logout as auth_logout
from django.contrib.auth.decorators import login_required
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.core.mail import send_mail
from django.db import IntegrityError, transaction
from django.db.models import F
from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils import timezone
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_http_methods

from .models import (Customer, InventoryProduct, InvoiceReminder, LedgerEntry, Organization, OrganizationNotification,
                     OrganizationSubscription, StaffMember, StockMovement, SubscriptionBillingRecord)

logger = logging.getLogger(__name__)

ONBOARDING_BUSINESS_TYPES = {
    "FMCG & Bulk Food Commodities",
    "Building Materials & Hardware",
    "Pharmaceutical & Medical Wholesale",
    "Agricultural Inputs & Cold Chain",
    "Electronics & Appliances Distribution",
    "Textiles & General Merchandise",
    "Others",
}
ONBOARDING_COUNTRIES = {
    "Nigeria", "Kenya", "Ghana", "South Africa", "United Kingdom", "United States",
}
ONBOARDING_CURRENCIES = {"NGN", "KES", "USD", "GHS", "ZAR", "GBP"}
ONBOARDING_CREDIT_TERMS = {7, 14, 30, 60}
RETURNING_ACCOUNT_COOKIE = "ramzybalance_returning_account"


def _returning_home(request):
    if request.user.is_authenticated:
        membership = StaffMember.objects.select_related("organization").filter(
            user=request.user, is_active=True
        ).first()
        organization = membership.organization if membership else Organization.objects.filter(
            owner=request.user
        ).order_by("-created_at").first()
        if organization and not organization.onboarding_complete:
            return redirect("onboarding")
        return redirect("dashboard")
    if request.COOKIES.get(RETURNING_ACCOUNT_COOKIE) == "1":
        return redirect("login")
    return redirect("register")


def _remember_account_browser(request, response):
    response.set_cookie(
        RETURNING_ACCOUNT_COOKIE,
        "1",
        max_age=5 * 365 * 24 * 60 * 60,
        httponly=True,
        secure=request.is_secure(),
        samesite="Lax",
        path="/",
    )
    return response


def index(request):
    return _returning_home(request)


@ensure_csrf_cookie
def login(request):
    if request.user.is_authenticated:
        return _returning_home(request)
    return _remember_account_browser(request, render(request, "login.html"))


@ensure_csrf_cookie
def register(request):
    if request.user.is_authenticated:
        return _returning_home(request)
    return render(request, "register.html")


def terms_page(request):
    return render(request, "terms.html")


def privacy_page(request):
    return render(request, "privacy.html")


@require_http_methods(["GET", "POST"])
def register_api(request):
    """Create an owner account and an organization awaiting onboarding."""
    if request.method == "GET":
        return JsonResponse({"detail": "Submit registration details using POST."}, status=405)

    if not request.content_type or "application/json" not in request.content_type:
        return JsonResponse({"detail": "Expected an application/json request."}, status=415)

    try:
        payload = json.loads(request.body or b"{}")
    except (json.JSONDecodeError, UnicodeDecodeError):
        return JsonResponse({"detail": "The request body must contain valid JSON."}, status=400)
    if not isinstance(payload, dict):
        return JsonResponse({"detail": "The request body must be a JSON object."}, status=400)

    owner_name = str(payload.get("owner_name", "")).strip()
    organization_name = str(payload.get("organization_name", "")).strip()
    email = str(payload.get("email", "")).strip().lower()
    phone = str(payload.get("phone", "")).strip()
    password = payload.get("password", "")
    terms_accepted = payload.get("terms_accepted") is True
    errors = {}

    if len(owner_name) < 3 or len(owner_name) > 150:
        errors["owner_name"] = ["Enter your full name (3 to 150 characters)."]
    if len(organization_name) < 3 or len(organization_name) > 200:
        errors["organization_name"] = ["Enter a business name (3 to 200 characters)."]
    try:
        from django.core.validators import validate_email
        validate_email(email)
    except ValidationError:
        errors["email"] = ["Enter a valid email address."]
    if len(email) > 150:
        errors["email"] = ["Email address must be no longer than 150 characters."]
    digits = re.sub(r"\D", "", phone)
    if len(phone) > 32 or len(digits) < 7 or re.search(r"[^0-9+().\-\s]", phone):
        errors["phone"] = ["Enter a valid business phone number."]
    if not isinstance(password, str) or not password:
        errors["password"] = ["A password is required."]
    elif len(password) > 128:
        errors["password"] = ["Password must be 128 characters or fewer."]
    else:
        try:
            validate_password(password)
        except ValidationError as exc:
            errors["password"] = list(exc.messages)
    if not terms_accepted:
        errors["terms_accepted"] = ["Accept the terms to create an account."]

    User = get_user_model()
    if email and User.objects.filter(email__iexact=email).exists():
        errors["email"] = ["An account with this email address already exists. Sign in or use another email."]
    if errors:
        response = JsonResponse(errors, status=400)
        if email and User.objects.filter(email__iexact=email).exists():
            _remember_account_browser(request, response)
        return response

    first_name, _, last_name = owner_name.partition(" ")
    try:
        with transaction.atomic():
            user = User.objects.create_user(
                username=email,
                email=email,
                password=password,
                first_name=first_name,
                last_name=last_name,
            )
            organization = Organization.objects.create(
                owner=user,
                name=organization_name,
                email=email,
                phone=phone,
                terms_accepted_at=timezone.now(),
            )
    except IntegrityError:
        return JsonResponse(
            {"email": ["An account with this email address already exists. Sign in or use another email."]},
            status=400,
        )

    welcome_email_status = "failed"
    try:
        login_url = _app_absolute_url(request, reverse("login"))
        welcome_sent = send_mail(
            "Welcome to RamzyBalance",
            (
                f"Hello {owner_name},\n\n"
                f"Welcome to RamzyBalance. Your administrator account for {organization_name} has been created.\n\n"
                f"Sign in here: {login_url}\n\n"
                "You can continue setting up your organization after signing in. "
                "If you did not create this account, please contact support.\n\n"
                "RamzyBalance Support"
            ),
            settings.DEFAULT_FROM_EMAIL,
            [user.email],
            fail_silently=False,
        )
        if welcome_sent:
            welcome_email_status = (
                "console"
                if settings.EMAIL_BACKEND == "django.core.mail.backends.console.EmailBackend"
                else "sent"
            )
        else:
            logger.error("Mail backend accepted no welcome email for newly registered user %s", user.pk)
    except Exception:
        logger.exception("Welcome email could not be sent for newly registered user %s", user.pk)

    auth_login(request, user)
    response = JsonResponse(
        {
            "detail": "Registration complete. Continue with organization onboarding.",
            "user": {"id": user.pk, "name": owner_name, "email": user.email},
            "organization": {"id": organization.pk, "name": organization.name, "onboarding_complete": False},
            "welcome_email_status": welcome_email_status,
        },
        status=201,
    )
    return _remember_account_browser(request, response)


@require_http_methods(["POST"])
def login_api(request):
    """Authenticate a workspace user and establish a Django session."""
    payload, error = _read_json_payload(request)
    if error:
        return error
    email = str(payload.get("email", "")).strip().lower()
    password = payload.get("password", "")
    if not email or not isinstance(password, str) or not password:
        return JsonResponse({"detail": "Enter your email address and password."}, status=400)

    User = get_user_model()
    user_record = User.objects.filter(email__iexact=email, is_active=True).first()
    user = authenticate(request, username=user_record.get_username(), password=password) if user_record else None
    if user is None:
        return JsonResponse({"detail": "The email address or password is incorrect."}, status=401)

    membership = StaffMember.objects.select_related("organization").filter(user=user).first()
    if membership and (not membership.is_active or not membership.organization.onboarding_complete):
        return JsonResponse({"detail": "This staff account is inactive or its organization is unavailable."}, status=403)
    organization = membership.organization if membership else Organization.objects.filter(owner=user).first()
    if membership and not organization:
        return JsonResponse({"detail": "This staff account is not attached to an active organization."}, status=403)
    auth_login(request, user)
    session_settings = (organization.app_settings or {}) if organization else {}
    request.session.set_expiry(int(session_settings.get("sessionTimeoutMinutes", 30)) * 60)
    response = JsonResponse({
        "authenticated": True,
        "user": {
            "id": user.pk,
            "name": user.get_full_name() or user.email,
            "email": user.email,
            "role": membership.role if membership else "Owner / Administrator",
            "staff_id": membership.pk if membership else None,
            "organization_id": organization.pk if organization else None,
            "organization_name": organization.name if organization else "",
            "organization_phone": organization.phone if organization else "",
            "organization_currency": organization.currency if organization else "NGN",
            "organization_business_type": organization.business_type if organization else "",
            "onboarding_complete": organization.onboarding_complete if organization else None,
        },
    })
    return _remember_account_browser(request, response)


@require_http_methods(["POST"])
def logout_api(request):
    """End the current Django session while preserving the returning-account preference."""
    was_authenticated = request.user.is_authenticated
    auth_logout(request)
    response = JsonResponse({"authenticated": False})
    return _remember_account_browser(request, response) if was_authenticated else response


@require_http_methods(["POST"])
def password_reset_request_api(request):
    """Send a single-use Django password reset link without account enumeration."""
    payload, error = _read_json_payload(request)
    if error:
        return error
    email = str(payload.get("email", "")).strip().lower()
    try:
        from django.core.validators import validate_email
        validate_email(email)
    except ValidationError:
        return JsonResponse({"email": ["Enter a valid email address."]}, status=400)

    User = get_user_model()
    user = User.objects.filter(email__iexact=email, is_active=True).first()
    if user and user.has_usable_password():
        uid = urlsafe_base64_encode(force_bytes(user.pk))
        token = default_token_generator.make_token(user)
        reset_url = _app_absolute_url(request, reverse("reset-password"))
        reset_url = f"{reset_url}?uid={uid}&token={token}"
        try:
            reset_sent = send_mail(
                "Reset your RamzyBalance password",
                f"A password reset was requested for your account. Use this one-time link within 15 minutes to choose a new password:\n\n{reset_url}\n\nIf you did not request this, you can ignore this email.",
                settings.DEFAULT_FROM_EMAIL,
                [user.email],
                fail_silently=False,
            )
            if not reset_sent:
                logger.error("Mail backend accepted no password reset email for user %s", user.pk)
        except Exception:
            logger.exception("Password reset email could not be sent for user %s", user.pk)
    return JsonResponse({
        "detail": "If an active account matches that email, password reset instructions have been sent.",
        "email_delivery_mode": (
            "console"
            if settings.EMAIL_BACKEND == "django.core.mail.backends.console.EmailBackend"
            else "smtp"
        ),
    })


@require_http_methods(["POST"])
def password_reset_confirm_api(request):
    """Verify a reset token and securely replace the user's password."""
    payload, error = _read_json_payload(request)
    if error:
        return error
    email = str(payload.get("email", "")).strip().lower()
    uid = str(payload.get("uid", "")).strip()
    token = str(payload.get("token", "")).strip()
    password = payload.get("new_password", "")
    confirm_password = payload.get("re_new_password", password)
    errors = {}
    if not email:
        errors["email"] = ["Enter the email address for this account."]
    if not token:
        errors["token"] = ["Use the reset link from your email or enter its token."]
    if not isinstance(password, str) or not password:
        errors["new_password"] = ["Enter a new password."]
    if password != confirm_password:
        errors["re_new_password"] = ["The password confirmation does not match."]
    if errors:
        return JsonResponse(errors, status=400)

    User = get_user_model()
    user = None
    if uid:
        try:
            user_id = force_str(urlsafe_base64_decode(uid))
            user = User.objects.filter(pk=user_id, is_active=True).first()
        except (ValueError, TypeError, OverflowError, UnicodeDecodeError, binascii.Error):
            user = None
    if user is None and email:
        user = User.objects.filter(email__iexact=email, is_active=True).first()
    if user is None or user.email.lower() != email or not default_token_generator.check_token(user, token):
        return JsonResponse({"token": ["This password reset link is invalid or has expired. Request a new link."]}, status=400)

    try:
        validate_password(password, user)
    except ValidationError as exc:
        return JsonResponse({"new_password": list(exc.messages)}, status=400)
    user.set_password(password)
    user.save(update_fields=["password"])
    return JsonResponse({"detail": "Password updated. You can now sign in with your new password."})


@require_http_methods(["POST"])
def organizations_api(request):
    """Complete the authenticated owner's pending organization profile."""
    if not request.user.is_authenticated:
        return JsonResponse({"detail": "Sign in before completing organization setup."}, status=401)
    payload, error = _read_json_payload(request)
    if error:
        return error

    business_name = str(payload.get("name", "")).strip()
    business_type = str(payload.get("business_type", "")).strip()
    business_type_other = str(payload.get("business_type_other", "")).strip()
    address = str(payload.get("address", "")).strip()
    country = str(payload.get("country", "")).strip()
    currency = str(payload.get("currency", "")).strip().upper()
    phone = str(payload.get("phone", "")).strip()
    email = str(payload.get("email", "")).strip().lower()
    owner_name = str(payload.get("owner_name", "")).strip()
    owner_role = str(payload.get("owner_role", "Managing Director")).strip() or "Managing Director"
    try:
        credit_terms = int(payload.get("default_credit_terms", 14))
    except (TypeError, ValueError):
        credit_terms = -1

    field_errors = {}
    if not 3 <= len(business_name) <= 200:
        field_errors["name"] = ["Business name must be between 3 and 200 characters."]
    if business_type not in ONBOARDING_BUSINESS_TYPES:
        field_errors["business_type"] = ["Choose a valid business category."]
    if business_type == "Others":
        if not 3 <= len(business_type_other) <= 120:
            field_errors["business_type_other"] = ["Describe your business category (3 to 120 characters)."]
    elif business_type_other:
        field_errors["business_type_other"] = ["Only provide a custom category when Others is selected."]
    if not 5 <= len(address) <= 300:
        field_errors["address"] = ["Business address must be between 5 and 300 characters."]
    if country not in ONBOARDING_COUNTRIES:
        field_errors["country"] = ["Choose a supported country."]
    if currency not in ONBOARDING_CURRENCIES:
        field_errors["currency"] = ["Choose a supported ledger currency."]
    if credit_terms not in ONBOARDING_CREDIT_TERMS:
        field_errors["default_credit_terms"] = ["Choose 7, 14, 30, or 60 days."]
    phone_digits = re.sub(r"\D", "", phone)
    if len(phone) > 32 or len(phone_digits) < 7 or re.search(r"[^0-9+().\-\s]", phone):
        field_errors["phone"] = ["Enter a valid business phone number."]
    try:
        validate_email(email)
    except ValidationError:
        field_errors["email"] = ["Enter a valid accounts or owner email address."]
    if len(email) > 254:
        field_errors["email"] = ["Email address must be no longer than 254 characters."]
    if not 3 <= len(owner_name) <= 150:
        field_errors["owner_name"] = ["Owner name must be between 3 and 150 characters."]
    if len(owner_role) > 120:
        field_errors["owner_role"] = ["Owner title must be no longer than 120 characters."]
    if field_errors:
        return JsonResponse(field_errors, status=400)

    with transaction.atomic():
        organization = (
            Organization.objects.select_for_update()
            .filter(owner=request.user, onboarding_complete=False)
            .order_by("-created_at")
            .first()
        )
        if organization is None:
            existing = Organization.objects.filter(owner=request.user, onboarding_complete=True).first()
            if existing:
                return JsonResponse({"detail": "Organization onboarding has already been completed."}, status=409)
            return JsonResponse({"detail": "No pending organization was found for this account."}, status=404)

        organization.name = business_name
        organization.business_type = business_type
        organization.business_type_other = business_type_other
        organization.address = address
        organization.country = country
        organization.currency = currency
        organization.default_credit_terms = credit_terms
        organization.phone = phone
        organization.email = email
        organization.owner_role = owner_role
        organization.onboarding_complete = True
        organization.app_settings = {**DEFAULT_ORG_SETTINGS, "defaultCreditTerms": credit_terms}
        organization.save()
        today = timezone.localdate()
        expires = today + timedelta(days=30)
        subscription = OrganizationSubscription.objects.create(
            organization=organization, plan_id="trial", plan_name="Free Trial", status="trialing",
            price=Decimal("0"), currency="NGN", billing_interval="30_days", customer_limit=25,
            starts_at=today, expires_at=expires, next_billing_date=expires, trial_used=True,
            trial_starts_at=today, trial_expires_at=expires, payment_status="no_payment_required",
            payment_method="No Payment Required During 30-Day Trial", auto_renew=False,
        )
        SubscriptionBillingRecord.objects.create(
            organization=organization, reference="TRIAL-" + secrets.token_hex(6).upper(),
            invoice_no="SUB-" + secrets.token_hex(4).upper(), plan_id="trial",
            plan_name="30-Day Free Trial (25-Customer Limit)", amount=Decimal("0"), method="Free Trial Activation (No Charge)",
            status="Successful", date=today, period=f"{today.isoformat()} – {expires.isoformat()}", action_type="trial",
        )

        owner_first_name, _, owner_last_name = owner_name.partition(" ")
        request.user.first_name = owner_first_name
        request.user.last_name = owner_last_name
        request.user.save(update_fields=["first_name", "last_name"])

    return JsonResponse({
        "id": organization.pk,
        "name": organization.name,
        "business_type": organization.business_type,
        "business_type_other": organization.business_type_other,
        "address": organization.address,
        "country": organization.country,
        "currency": organization.currency,
        "default_credit_terms": organization.default_credit_terms,
        "phone": organization.phone,
        "email": organization.email,
        "owner_name": owner_name,
        "owner_role": organization.owner_role,
        "onboarding_complete": organization.onboarding_complete,
    }, status=200)


def _read_json_payload(request):
    if not request.content_type or "application/json" not in request.content_type:
        return None, JsonResponse({"detail": "Expected an application/json request."}, status=415)
    try:
        payload = json.loads(request.body or b"{}")
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None, JsonResponse({"detail": "The request body must contain valid JSON."}, status=400)
    if not isinstance(payload, dict):
        return None, JsonResponse({"detail": "The request body must be a JSON object."}, status=400)
    return payload, None


def _app_absolute_url(request, path):
    if settings.PUBLIC_APP_URL:
        return f"{settings.PUBLIC_APP_URL}{path}"
    return request.build_absolute_uri(path)


@ensure_csrf_cookie
def forgot_password(request):
    return render(request, "forgot-password.html")


@ensure_csrf_cookie
def reset_password(request):
    return render(request, "reset-password.html")


@login_required
@ensure_csrf_cookie
def onboarding(request):
    organization = Organization.objects.filter(owner=request.user).order_by("-created_at").first()
    if organization and organization.onboarding_complete:
        return redirect("dashboard")
    return render(request, "onboarding.html", {"onboarding_org": organization})

@login_required
def dashboard(request):
    return render(request, "pages/dashboard.html")


@login_required
@require_http_methods(["GET"])
def dashboard_api(request):
    """Return dashboard metrics from the signed-in user's organization."""
    organization = _inventory_org(request)
    if organization is None:
        return JsonResponse({"detail": "Complete organization onboarding before opening the dashboard."}, status=409)
    denied = _permission_denied(request, "reports")
    if denied:
        return denied

    today = timezone.localdate()
    range_key = request.GET.get("range", "30d")
    if range_key == "custom":
        try:
            start = date.fromisoformat(request.GET.get("start", ""))
            end = date.fromisoformat(request.GET.get("end", ""))
        except ValueError:
            return JsonResponse({"detail": "Choose a valid custom start and end date."}, status=400)
        if start > end or (end - start).days > 365 or end > today:
            return JsonResponse({"detail": "Custom dates must be ordered, no more than 366 days apart, and not in the future."}, status=400)
    elif range_key in {"today", "7d", "30d", "90d"}:
        days = {"today": 1, "7d": 7, "30d": 30, "90d": 90}[range_key]
        start, end = today - timedelta(days=days - 1), today
    else:
        return JsonResponse({"detail": "Choose a supported dashboard date range."}, status=400)

    entries = LedgerEntry.objects.filter(organization=organization, status="Posted").select_related("customer")
    period_entries = list(entries.filter(posted_at__date__gte=start, posted_at__date__lte=end))
    customers = list(Customer.objects.filter(organization=organization, is_active=True))
    customer_totals = {}
    for entry in entries:
        row = customer_totals.setdefault(entry.customer_id, {"balance": Decimal("0"), "overdue": Decimal("0")})
        row["balance"] += entry.debit - entry.credit
    grace_days = int((organization.app_settings or {}).get("gracePeriodDays", 3))
    overdue_cutoff = today - timedelta(days=grace_days)
    for invoice in _invoice_summaries(organization):
        if invoice.get("dueDate") and invoice["dueDate"] < overdue_cutoff.isoformat() and invoice.get("remainingBalance", 0) > 0:
            customer_totals.setdefault(int(invoice["customerId"]), {"balance": Decimal("0"), "overdue": Decimal("0")})["overdue"] += Decimal(str(invoice["remainingBalance"]))
    credit_sales = sum((e.debit for e in period_entries if e.entry_type == LedgerEntry.SALE), Decimal("0"))
    collected = sum((e.credit for e in period_entries if e.entry_type == LedgerEntry.PAYMENT), Decimal("0"))
    collected -= sum((e.debit for e in period_entries if e.entry_type == LedgerEntry.ADJUSTMENT and e.details.get("direction") == "DEBIT_INCREASE_DEBT"), Decimal("0"))
    receivables = sum((max(Decimal("0"), totals["balance"]) for totals in customer_totals.values()), Decimal("0"))
    overdue = sum((min(max(Decimal("0"), customer_totals.get(c.pk, {}).get("overdue", Decimal("0"))), max(Decimal("0"), customer_totals.get(c.pk, {}).get("balance", Decimal("0")))) for c in customers), Decimal("0"))
    eligible_customers = [c for c in customers if not c.is_suspended]
    limits = sum((c.credit_limit for c in eligible_customers), Decimal("0"))
    available = sum((max(Decimal("0"), c.credit_limit - max(Decimal("0"), customer_totals.get(c.pk, {}).get("balance", Decimal("0")))) for c in eligible_customers), Decimal("0"))

    attention = []
    distribution = {"active": Decimal("0"), "approaching": Decimal("0"), "overdue": Decimal("0"), "exceeded": Decimal("0")}
    for customer in customers:
        totals = customer_totals.get(customer.pk, {"balance": Decimal("0"), "overdue": Decimal("0")})
        balance = max(Decimal("0"), totals["balance"])
        overdue_amount = min(balance, max(Decimal("0"), totals["overdue"]))
        utilization = (balance / customer.credit_limit * 100) if customer.credit_limit else Decimal("0")
        threshold = int((organization.app_settings or {}).get("warningThresholdPercent", 80))
        status = "Suspended" if customer.is_suspended else "Credit Exceeded" if balance > customer.credit_limit else "Overdue" if overdue_amount else "Approaching Limit" if customer.credit_limit and utilization >= threshold else "Active"
        category = {"Active": "active", "Approaching Limit": "approaching", "Overdue": "overdue"}.get(status, "exceeded")
        distribution[category] += balance
        if balance and status != "Active":
            attention.append({"id": customer.pk, "businessName": customer.business_name, "fullName": customer.full_name, "phone": customer.phone, "status": status, "outstandingBalance": float(balance), "overdueAmount": float(overdue_amount), "creditLimit": float(customer.credit_limit)})
    attention.sort(key=lambda item: (item["status"] not in {"Suspended", "Credit Exceeded", "Overdue"}, -item["overdueAmount"], -item["outstandingBalance"]))

    labels, sales, payments = [], [], []
    span = (end - start).days
    bucket_days = max(1, (span + 29) // 30)
    bucket_count = (span + bucket_days) // bucket_days
    sales_buckets, payment_buckets = [Decimal("0")] * bucket_count, [Decimal("0")] * bucket_count
    for index in range(bucket_count):
        bucket_start = start + timedelta(days=index * bucket_days)
        bucket_end = min(end, bucket_start + timedelta(days=bucket_days - 1))
        labels.append(bucket_start.strftime("%b %d") if bucket_start.month == bucket_end.month else bucket_start.strftime("%b %d"))
    for entry in period_entries:
        idx = min(bucket_count - 1, max(0, ((entry.posted_at.date() - start).days) // bucket_days))
        if entry.entry_type == LedgerEntry.SALE:
            sales_buckets[idx] += entry.debit
        elif entry.entry_type == LedgerEntry.PAYMENT:
            payment_buckets[idx] += entry.credit
        elif entry.entry_type == LedgerEntry.ADJUSTMENT and entry.details.get("direction") == "DEBIT_INCREASE_DEBT":
            payment_buckets[idx] -= entry.debit
    sales = [float(value) for value in sales_buckets]
    payments = [float(value) for value in payment_buckets]

    products = list(InventoryProduct.objects.filter(organization=organization, is_active=True))
    low = [p for p in products if 0 < p.quantity <= p.low_stock_threshold]
    out = [p for p in products if p.quantity <= 0]
    def product_json(p, status):
        return {"id": p.pk, "name": p.name, "sku": p.sku, "quantity": float(p.quantity), "low_stock_threshold": float(p.low_stock_threshold), "unit": p.unit, "status": status}
    recent = [{"id": e.pk, "reference": e.reference, "customerId": e.customer_id, "customerName": e.customer.business_name, "description": e.description, "debit": float(e.debit), "credit": float(e.credit), "type": e.get_entry_type_display(), "status": e.status, "date": timezone.localtime(e.posted_at).isoformat()} for e in entries.order_by("-posted_at", "-pk")[:10]]
    return JsonResponse({
        "organization": {"id": organization.pk, "name": organization.name, "businessType": organization.business_type_other if organization.business_type == "Others" else organization.business_type, "currency": organization.currency},
        "range": {"key": range_key, "start": start.isoformat(), "end": end.isoformat()},
        "metrics": {"totalReceivables": float(receivables), "totalCollected": float(collected), "totalCreditSales": float(credit_sales), "overdueDebts": float(overdue), "activeCustomersCount": sum(1 for c in customers if not c.is_suspended), "totalCustomersCount": len(customers), "availableCreditExposure": float(available), "totalCreditLimits": float(limits)},
        "chartData": {"months": labels, "creditSales": sales, "collections": payments, "debtDistribution": [float(distribution[k]) for k in ("active", "approaching", "overdue", "exceeded")]},
        "recentTransactions": recent, "attentionCustomers": attention[:10],
        "inventory": {"summary": {"totalGoods": len(products), "totalStockQuantity": sum((p.quantity for p in products), Decimal("0")), "lowStockCount": len(low), "outOfStockCount": len(out)}, "alerts": [product_json(p, "out_of_stock") for p in out[:3]] + [product_json(p, "low_stock") for p in low[:3]]},
    })


ROLE_PERMISSIONS = {
    StaffMember.OWNER: {"credit_sales", "payments", "customers", "credit_limits", "adjustments", "suspensions", "staff", "inventory", "reports", "settings", "subscription", "billing"},
    StaffMember.MANAGER: {"credit_sales", "payments", "customers", "credit_limits", "suspensions", "inventory", "reports"},
    StaffMember.CASHIER: {"credit_sales", "payments", "customers", "reports"},
}


def _inventory_org(request):
    """Resolve the authenticated user's single organization, owner or staff."""
    owner_org = Organization.objects.filter(owner=request.user, onboarding_complete=True).first()
    if owner_org:
        return owner_org
    membership = StaffMember.objects.select_related("organization").filter(
        user=request.user, is_active=True, organization__onboarding_complete=True
    ).first()
    return membership.organization if membership else None


def _can(request, permission):
    if Organization.objects.filter(owner=request.user, onboarding_complete=True).exists():
        return True
    membership = StaffMember.objects.filter(user=request.user, is_active=True).first()
    return bool(membership and permission in ROLE_PERMISSIONS.get(membership.role, set()))


def _permission_denied(request, permission):
    return None if _can(request, permission) else _inventory_error("Your staff role does not allow this action.", 403)


def _inventory_status(product):
    if product.quantity <= 0:
        return "out_of_stock"
    if product.quantity <= product.low_stock_threshold:
        return "low_stock"
    return "in_stock"


def _inventory_product_json(product):
    return {
        "id": product.pk, "organization_id": product.organization_id, "name": product.name,
        "sku": product.sku, "category": product.category, "supplier": product.supplier,
        "description": product.description, "selling_price": float(product.selling_price),
        "cost_price": float(product.cost_price), "quantity": float(product.quantity),
        "unit": product.unit, "low_stock_threshold": float(product.low_stock_threshold),
        "status": _inventory_status(product), "is_archived": not product.is_active,
        "date_added": product.created_at.date().isoformat(), "last_updated": product.updated_at.isoformat(),
    }


def _inventory_error(detail, status=400):
    return JsonResponse({"detail": detail}, status=status)


@login_required
@require_http_methods(["GET", "POST", "PATCH"])
def staff_api(request):
    organization = _inventory_org(request)
    if organization is None or not _can(request, "staff"):
        return _inventory_error("Only the organization owner can manage staff accounts.", 403)
    User = get_user_model()
    if request.method == "GET":
        members = StaffMember.objects.filter(organization=organization).select_related("user")
        rows = [{
            "id": str(member.pk), "name": member.user.get_full_name() or member.user.email,
            "email": member.user.email, "phone": member.phone, "role": member.role,
            "branch": member.branch, "status": "Active" if member.is_active else "Inactive",
            "lastActive": member.user.last_login.isoformat() if member.user.last_login else "Never",
        } for member in members]
        return JsonResponse(rows, safe=False)

    payload, error = _read_json_payload(request)
    if error:
        return error
    if request.method == "PATCH":
        try:
            member_id = int(payload.get("id"))
        except (TypeError, ValueError):
            return _inventory_error("Choose a valid staff account.")
        member = StaffMember.objects.filter(pk=member_id, organization=organization).first()
        if not member:
            return _inventory_error("Staff account not found.", 404)
        member.is_active = payload.get("is_active") is True
        member.user.is_active = member.is_active
        member.user.save(update_fields=["is_active"])
        member.save(update_fields=["is_active", "updated_at"])
        return JsonResponse({"id": str(member.pk), "status": "Active" if member.is_active else "Inactive"})

    member_id = payload.get("id")
    if member_id not in (None, ""):
        try:
            member_id = int(member_id)
        except (TypeError, ValueError):
            return _inventory_error("Choose a valid staff account.")
    else:
        member_id = None
    member = StaffMember.objects.filter(pk=member_id, organization=organization).select_related("user").first() if member_id else None
    if member_id and not member:
        return _inventory_error("Staff account not found in this organization.", 404)
    name = str(payload.get("name", "")).strip()
    email = str(payload.get("email", "")).strip().lower()
    phone = str(payload.get("phone", "")).strip()
    role = str(payload.get("role", StaffMember.CASHIER)).strip()
    branch = str(payload.get("branch", "")).strip()
    password = payload.get("password", "")
    if not 3 <= len(name) <= 150 or len(phone) > 32 or len(re.sub(r"\D", "", phone)) < 7 or re.search(r"[^0-9+().\-\s]", phone) or len(branch) > 160:
        return _inventory_error("Enter a valid full name, phone number, and branch.")
    try:
        validate_email(email)
    except ValidationError:
        return _inventory_error("Enter a valid staff email address.")
    if len(email) > 150:
        return _inventory_error("Staff email must not exceed 150 characters so it can be used as a sign-in name.")
    if role not in {StaffMember.OWNER, StaffMember.MANAGER, StaffMember.CASHIER}:
        return _inventory_error("Choose a supported staff role.")
    if not member and (not isinstance(password, str) or not password):
        return _inventory_error("Set a temporary password for the new staff account.")
    if password and not isinstance(password, str):
        return _inventory_error("Password must be text.")
    if User.objects.filter(email__iexact=email).exclude(pk=member.user_id if member else None).exists() or User.objects.filter(username__iexact=email).exclude(pk=member.user_id if member else None).exists():
        return _inventory_error("That email already belongs to an account.", 409)
    if password:
        candidate = User(username=email, email=email, first_name=name[:150])
        try:
            validate_password(password, candidate)
        except ValidationError as exc:
            return _inventory_error(" ".join(exc.messages))
    with transaction.atomic():
        first_name, _, last_name = name.partition(" ")
        if member:
            user = member.user
            user.username, user.email, user.first_name, user.last_name = email, email, first_name, last_name
        else:
            user = User(username=email, email=email, first_name=first_name, last_name=last_name)
        if password:
            user.set_password(password)
        user.is_active = True
        user.save()
        if member:
            member.phone, member.role, member.branch, member.is_active = phone, role, branch, True
            member.save()
        else:
            member = StaffMember.objects.create(organization=organization, user=user, phone=phone, role=role, branch=branch)
    result = {"id": str(member.pk), "name": name, "email": email, "phone": phone, "role": role, "branch": branch, "status": "Active", "lastActive": "Never"}
    if password:
        result["temporary_password"] = password
    return JsonResponse(result, status=201 if not member_id else 200)


DEFAULT_ORG_SETTINGS = {
    "defaultCreditTerms": 14, "defaultCreditLimit": 2500000,
    "warningThresholdPercent": 80, "blockOnExceedLimit": True,
    "gracePeriodDays": 3, "invoicePrefix": "INV", "receiptPrefix": "RCP",
    "paymentMethods": ["Bank Transfer", "POS", "Cash", "Other"],
    "invoiceFooterNote": "", "sessionTimeoutMinutes": 30,
    "requireReversalReason": True, "twoFactorAdmin": True,
    "emailNotifications": True, "smsPaymentAlerts": True,
    "creditThresholdAlerts": True, "dailySummaryDigest": True,
}


def _organization_settings_json(organization):
    settings_data = {**DEFAULT_ORG_SETTINGS, **(organization.app_settings or {})}
    settings_data["defaultCreditTerms"] = organization.default_credit_terms
    return {
        "id": organization.pk, "businessName": organization.name,
        "businessType": organization.business_type_other if organization.business_type == "Others" else organization.business_type,
        "address": organization.address, "phone": organization.phone,
        "email": organization.email, "currency": organization.currency,
        "taxId": organization.tax_id, "logoData": organization.logo_data,
        "defaultCreditTerms": organization.default_credit_terms,
        "settings": settings_data,
    }


@login_required
@require_http_methods(["GET", "PATCH"])
def organization_settings_api(request):
    organization = _inventory_org(request)
    if organization is None or not _can(request, "settings"):
        return _inventory_error("Only an organization administrator can view or change organization settings.", 403)
    if request.method == "GET":
        return JsonResponse(_organization_settings_json(organization))
    payload, error = _read_json_payload(request)
    if error:
        return error

    business_name = str(payload.get("businessName", organization.name)).strip()
    business_type = str(payload.get("businessType", organization.business_type_other or organization.business_type)).strip()
    address = str(payload.get("address", organization.address)).strip()
    phone = str(payload.get("phone", organization.phone)).strip()
    email = str(payload.get("email", organization.email)).strip().lower()
    tax_id = str(payload.get("taxId", organization.tax_id)).strip()
    currency = str(payload.get("currency", organization.currency)).strip().upper()
    if not 3 <= len(business_name) <= 200 or len(business_type) > 120 or not 5 <= len(address) <= 300:
        return _inventory_error("Enter a business name, category, and address within the allowed lengths.")
    phone_digits = re.sub(r"\D", "", phone)
    if len(phone) > 32 or len(phone_digits) < 7 or re.search(r"[^0-9+().\-\s]", phone):
        return _inventory_error("Enter a valid business phone number.")
    try:
        validate_email(email)
    except ValidationError:
        return _inventory_error("Enter a valid accounts email address.")
    if currency not in ONBOARDING_CURRENCIES or len(tax_id) > 80:
        return _inventory_error("Choose a supported currency and a tax ID no longer than 80 characters.")
    if currency != organization.currency and LedgerEntry.objects.filter(organization=organization).exists():
        return _inventory_error("Currency cannot be changed after ledger entries exist because existing amounts are not converted.", 409)

    logo_data = payload.get("logoData", organization.logo_data)
    if not isinstance(logo_data, str) or len(logo_data) > 2800000:
        return _inventory_error("Logo must be an image no larger than 2 MB.")
    if logo_data:
        match = re.fullmatch(r"data:image/(png|jpeg|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)", logo_data)
        if not match:
            return _inventory_error("Upload a valid PNG, JPEG, WebP, or SVG logo.")
        try:
            if len(base64.b64decode(match.group(2), validate=True)) > 2 * 1024 * 1024:
                return _inventory_error("Logo must be no larger than 2 MB.")
        except (binascii.Error, ValueError):
            return _inventory_error("Logo file data is invalid.")

    current = {**DEFAULT_ORG_SETTINGS, **(organization.app_settings or {}), "defaultCreditTerms": organization.default_credit_terms}
    incoming = payload.get("settings", {})
    if not isinstance(incoming, dict):
        return _inventory_error("Settings must be an object.")
    allowed = set(DEFAULT_ORG_SETTINGS)
    if set(incoming) - allowed:
        return _inventory_error("One or more settings are not supported.")
    merged = {**current, **incoming}
    try:
        merged["defaultCreditTerms"] = int(merged["defaultCreditTerms"])
        merged["defaultCreditLimit"] = Decimal(str(merged["defaultCreditLimit"]))
        merged["warningThresholdPercent"] = int(merged["warningThresholdPercent"])
        merged["gracePeriodDays"] = int(merged["gracePeriodDays"])
        merged["sessionTimeoutMinutes"] = int(merged["sessionTimeoutMinutes"])
    except Exception:
        return _inventory_error("Credit, warning, grace, and session settings must be valid numbers.")
    if merged["defaultCreditTerms"] not in {7, 14, 30, 60} or not _fits_decimal(merged["defaultCreditLimit"], 14, 2):
        return _inventory_error("Default credit terms or credit limit are outside supported limits.")
    if merged["warningThresholdPercent"] not in {50, 55, 60, 65, 70, 75, 80, 85, 90, 95}:
        return _inventory_error("Credit warning threshold must be between 50% and 95% in 5% steps.")
    if not 0 <= merged["gracePeriodDays"] <= 30 or merged["sessionTimeoutMinutes"] not in {15, 30, 60}:
        return _inventory_error("Grace period must be 0–30 days and session timeout must be 15, 30, or 60 minutes.")
    boolean_settings = {"blockOnExceedLimit", "requireReversalReason", "twoFactorAdmin", "emailNotifications", "smsPaymentAlerts", "creditThresholdAlerts", "dailySummaryDigest"}
    if any(not isinstance(merged[key], bool) for key in boolean_settings):
        return _inventory_error("Toggle settings must be true or false.")
    methods = merged["paymentMethods"]
    if not isinstance(methods, list) or not methods or any(not isinstance(method, str) for method in methods) or set(methods) - {"Bank Transfer", "POS", "Cash", "Other"}:
        return _inventory_error("Select at least one supported customer payment method.")
    merged["defaultCreditLimit"] = float(merged["defaultCreditLimit"])
    merged["invoicePrefix"] = str(merged["invoicePrefix"]).strip()
    merged["receiptPrefix"] = str(merged["receiptPrefix"]).strip()
    merged["invoiceFooterNote"] = str(merged["invoiceFooterNote"])
    if any(not re.fullmatch(r"[A-Za-z0-9_-]{1,16}", merged[key]) for key in ("invoicePrefix", "receiptPrefix")) or len(merged["invoiceFooterNote"]) > 1000:
        return _inventory_error("Document prefixes must be 1–16 letters, digits, underscores, or hyphens; footer limit is 1,000 characters.")

    organization.name, organization.business_type, organization.business_type_other = business_name, business_type, ""
    organization.address, organization.phone, organization.email = address, phone, email
    organization.currency, organization.tax_id, organization.logo_data = currency, tax_id, logo_data
    organization.default_credit_terms, organization.app_settings = merged["defaultCreditTerms"], merged
    organization.save()
    request.session.set_expiry(merged["sessionTimeoutMinutes"] * 60)
    return JsonResponse(_organization_settings_json(organization))


def _subscription_for(organization):
    today = timezone.localdate()
    expires = today + timedelta(days=30)
    subscription, _ = OrganizationSubscription.objects.get_or_create(
        organization=organization,
        defaults={"starts_at": today, "expires_at": expires, "next_billing_date": expires,
                  "trial_starts_at": today, "trial_expires_at": expires},
    )
    if subscription.status in {"trialing", "active"} and subscription.expires_at and subscription.expires_at < today:
        subscription.status = "expired"
        subscription.payment_status = "expired"
        subscription.auto_renew = False
        subscription.save(update_fields=["status", "payment_status", "auto_renew", "updated_at"])
    return subscription


SUBSCRIPTION_PLANS = [
    {
        "id": "trial", "name": "Free Trial", "price": 0, "currency": "NGN",
        "customer_limit": 25, "unlimited": False, "billing_interval": "30_days",
        "duration_days": 30, "badge": "30 days · no payment required", "recommended": False,
        "tagline": "Evaluate the complete bookkeeping workflow for 30 days, with no payment details required.",
        "features": [
            "Customer profiles, credit limits, and payment terms",
            "Credit sales, invoices, and partial payment tracking",
            "Double-entry ledger with transaction history",
            "Printable customer receipts and invoices",
            "Dashboard, standard financial reports, and CSV exports",
            "Organization settings and in-app notifications",
            "Staff roles and inventory tracking",
        ],
    },
    {
        "id": "basic", "name": "Basic", "price": 7000, "currency": "NGN",
        "customer_limit": 100, "unlimited": False, "billing_interval": "monthly",
        "duration_days": 30, "badge": "For growing businesses", "recommended": False,
        "tagline": "Core customer credit and bookkeeping tools for a growing wholesale business.",
        "features": [
            "Customer profiles, credit limits, and payment terms",
            "Credit sales, invoices, and partial payment tracking",
            "Double-entry ledger with transaction history",
            "Printable customer receipts and invoices",
            "Dashboard, standard financial reports, and CSV exports",
            "Organization settings and in-app notifications",
            "Staff roles and inventory tracking",
        ],
    },
    {
        "id": "pro", "name": "Pro", "price": 15000, "currency": "NGN",
        "customer_limit": None, "unlimited": True, "billing_interval": "monthly",
        "duration_days": 30, "badge": "For established operations", "recommended": True,
        "tagline": "Every bookkeeping capability with room to grow your customer portfolio without a plan cap.",
        "features": [
            "Unlimited active customer accounts",
            "Customer profiles, credit limits, and payment terms",
            "Credit sales, invoices, and partial payment tracking",
            "Double-entry ledger with transaction history",
            "Printable customer receipts and invoices",
            "Dashboard, standard financial reports, and CSV exports",
            "Organization settings and in-app notifications",
            "Staff roles and inventory tracking",
        ],
    },
]


def _subscription_json(organization, subscription):
    today = timezone.localdate()
    used = Customer.objects.filter(organization=organization, is_active=True).count()
    limit = subscription.customer_limit
    unlimited = limit is None
    percent = min(100, round(used * 100 / limit)) if limit else 0
    remaining = None if unlimited else max(0, limit - used)
    warning_level, warning_message = "normal", ""
    if subscription.status in {"expired", "cancelled"}:
        warning_level = "expired"
        warning_message = f"Your {subscription.plan_name} subscription has {subscription.status}. Renew to restore new customer creation."
    elif limit is not None and used >= limit:
        warning_level = "limit_100"
        warning_message = f"You have reached the {subscription.plan_name} plan limit of {limit} customers."
    elif limit is not None and percent >= 90:
        warning_level = "warning_90"
        warning_message = f"Critical usage alert: {used} of {limit} customer slots are in use."
    elif limit is not None and percent >= 80:
        warning_level = "warning_80"
        warning_message = f"Approaching customer limit: {used} of {limit} customer slots are in use."
    trial_days = max(0, (subscription.trial_expires_at - today).days) if subscription.trial_expires_at else 0
    return {
        "organization_id": organization.pk, "organization_name": organization.name,
        "plan_id": subscription.plan_id, "plan_name": subscription.plan_name,
        "status": subscription.status, "price": float(subscription.price),
        "currency": subscription.currency, "billing_interval": subscription.billing_interval,
        "customer_limit": limit, "unlimited": unlimited,
        "starts_at": subscription.starts_at.isoformat() if subscription.starts_at else None,
        "expires_at": subscription.expires_at.isoformat() if subscription.expires_at else None,
        "next_billing_date": subscription.next_billing_date.isoformat() if subscription.next_billing_date else None,
        "renewal_date": subscription.next_billing_date.isoformat() if subscription.next_billing_date else None,
        "trial_used": subscription.trial_used,
        "trial_starts_at": subscription.trial_starts_at.isoformat() if subscription.trial_starts_at else None,
        "trial_expires_at": subscription.trial_expires_at.isoformat() if subscription.trial_expires_at else None,
        "remaining_trial_days": trial_days, "payment_status": subscription.payment_status,
        "payment_method": subscription.payment_method, "auto_renew": subscription.auto_renew,
        "usage": {"organization_id": organization.pk, "plan_id": subscription.plan_id,
                  "plan_name": subscription.plan_name, "status": subscription.status,
                  "used": used, "actualCustomers": used, "limit": limit,
                  "unlimited": unlimited, "percent": percent, "remaining": remaining,
                  "warningLevel": warning_level, "warningMessage": warning_message},
        "can_manage": False,
        "is_pro_features_enabled": subscription.plan_id in {"trial", "pro"} and subscription.status not in {"expired", "cancelled"},
    }


def _billing_json(record):
    return {"id": str(record.pk), "reference": record.reference, "invoiceNo": record.invoice_no,
            "plan_id": record.plan_id, "plan_name": record.plan_name, "amount": float(record.amount),
            "currency": record.currency, "date": record.date.isoformat(), "method": record.method,
            "status": record.status, "period": record.period, "action_type": record.action_type}


@login_required
@require_http_methods(["GET"])
def subscription_plans_api(request):
    return JsonResponse(SUBSCRIPTION_PLANS, safe=False)


@login_required
@require_http_methods(["GET"])
def subscription_current_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding first.", 409)
    subscription = _subscription_for(organization)
    result = _subscription_json(organization, subscription)
    result["can_manage"] = _can(request, "subscription")
    return JsonResponse(result)


@login_required
@require_http_methods(["GET"])
def subscription_usage_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding first.", 409)
    return JsonResponse(_subscription_json(organization, _subscription_for(organization))["usage"])


@login_required
@require_http_methods(["GET"])
def subscription_billing_history_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding first.", 409)
    if not _can(request, "billing"):
        return _inventory_error("Only organization administrators can view SaaS billing history.", 403)
    records = SubscriptionBillingRecord.objects.filter(organization=organization)
    return JsonResponse([_billing_json(row) for row in records], safe=False)


@login_required
@require_http_methods(["POST"])
def subscription_trial_api(request):
    organization = _inventory_org(request)
    if organization is None or not _can(request, "subscription"):
        return _inventory_error("Only an organization administrator can activate the free trial.", 403)
    subscription = _subscription_for(organization)
    if subscription.trial_used:
        return _inventory_error("The organization has already used its free trial.", 409)
    today, expires = timezone.localdate(), timezone.localdate() + timedelta(days=30)
    with transaction.atomic():
        subscription.plan_id, subscription.plan_name, subscription.status = "trial", "Free Trial", "trialing"
        subscription.price, subscription.customer_limit = Decimal("0"), 25
        subscription.starts_at, subscription.expires_at, subscription.next_billing_date = today, expires, expires
        subscription.trial_used, subscription.trial_starts_at, subscription.trial_expires_at = True, today, expires
        subscription.payment_status, subscription.payment_method, subscription.auto_renew = "no_payment_required", "No Payment Required During 30-Day Trial", False
        subscription.save()
        reference = "TRIAL-" + secrets.token_hex(6).upper()
        SubscriptionBillingRecord.objects.create(organization=organization, reference=reference,
            invoice_no="SUB-" + secrets.token_hex(4).upper(), plan_id="trial",
            plan_name="30-Day Free Trial (25-Customer Limit)", amount=0, method="Free Trial Activation (No Charge)",
            status="Successful", date=today, period=f"{today.isoformat()} – {expires.isoformat()}", action_type="trial")
        OrganizationNotification.objects.create(organization=organization, reference_key=f"subscription:{reference}",
            type="success", category="Subscription & Billing", title="30-Day Free Trial Activated",
            message=f"Your organization has access to the full application with up to 25 active customers through {expires.isoformat()}.")
    return JsonResponse(_subscription_json(organization, subscription), status=201)


@login_required
@require_http_methods(["POST", "PATCH"])
def subscription_checkout_api(request):
    organization = _inventory_org(request)
    if organization is None or not _can(request, "subscription"):
        return _inventory_error("Only an organization administrator can start billing checkout.", 403)
    payload, error = _read_json_payload(request)
    if error:
        return error
    if request.method == "PATCH":
        reference = str(payload.get("reference", "")).strip()
        method = str(payload.get("payment_method", "")).strip()
        record = SubscriptionBillingRecord.objects.filter(organization=organization, reference=reference, status="Pending").first()
        if not record:
            return _inventory_error("Pending billing request was not found.", 404)
        if not method or len(method) > 160 or re.search(r"\d{12,19}", method):
            return _inventory_error("Enter a valid payment channel. Card numbers are not stored.")
        record.method = method
        record.save(update_fields=["method"])
        return JsonResponse(_billing_json(record))
    plan = next((p for p in SUBSCRIPTION_PLANS if p["id"] == str(payload.get("plan_id", "")) and p["id"] != "trial"), None)
    action = str(payload.get("action_type", "subscribe"))
    method = str(payload.get("payment_method", "")).strip()
    if plan is None or action not in {"subscribe", "upgrade", "downgrade", "renew"} or len(method) > 160:
        return _inventory_error("Choose a valid plan, billing action, and payment channel.")
    reference = "RB-GW-" + secrets.token_hex(8).upper()
    record = SubscriptionBillingRecord.objects.create(organization=organization, reference=reference,
        invoice_no="", plan_id=plan["id"], plan_name=plan["name"] + " Plan (Monthly)",
        amount=plan["price"], method=method or "Payment provider checkout", status="Pending",
        action_type=action, date=timezone.localdate())
    return JsonResponse({"reference": record.reference, "organization_id": organization.pk,
        "organization_name": organization.name, "plan_id": plan["id"], "plan_name": plan["name"],
        "amount": plan["price"], "currency": "NGN", "payment_method": record.method,
        "action_type": action, "status": "Pending", "checkout_url": None,
        "detail": "Checkout is pending provider setup. No charge has been made."}, status=201)


@login_required
@require_http_methods(["GET"])
def subscription_verify_api(request, reference):
    organization = _inventory_org(request)
    if organization is None or not _can(request, "subscription"):
        return _inventory_error("Only an organization administrator can verify billing.", 403)
    record = SubscriptionBillingRecord.objects.filter(organization=organization, reference=reference).first()
    if record is None:
        return _inventory_error("Billing reference was not found.", 404)
    subscription = _subscription_for(organization)
    return JsonResponse({"verified": record.status == "Successful", "status": record.status,
                         "record": _billing_json(record), "subscription": _subscription_json(organization, subscription),
                         "detail": "No payment-provider verification is configured; this record remains pending." if record.status == "Pending" else ""})


@login_required
@require_http_methods(["POST"])
def subscription_cancel_api(request):
    organization = _inventory_org(request)
    if organization is None or not _can(request, "subscription"):
        return _inventory_error("Only an organization administrator can cancel a subscription.", 403)
    payload, error = _read_json_payload(request)
    if error:
        return error
    reason = str(payload.get("reason", "Cancelled by organization administrator")).strip()[:500]
    subscription = _subscription_for(organization)
    subscription.status, subscription.payment_status, subscription.auto_renew = "cancelled", "cancelled", False
    subscription.next_billing_date = None
    subscription.save(update_fields=["status", "payment_status", "auto_renew", "next_billing_date", "updated_at"])
    OrganizationNotification.objects.create(organization=organization,
        reference_key="subscription-cancel:" + secrets.token_hex(8), type="warning",
        category="Subscription & Billing", title=f"Subscription Cancelled — {subscription.plan_name} Plan",
        message=f"Reason: {reason}. Existing ledger and customer records remain preserved.")
    return JsonResponse(_subscription_json(organization, subscription))


@login_required
@require_http_methods(["PATCH"])
def subscription_payment_method_api(request):
    organization = _inventory_org(request)
    if organization is None or not _can(request, "subscription"):
        return _inventory_error("Only an organization administrator can update billing preferences.", 403)
    payload, error = _read_json_payload(request)
    if error:
        return error
    method = str(payload.get("payment_method", "")).strip()
    if not method or len(method) > 160 or re.search(r"\d{12,19}", method):
        return _inventory_error("Enter a valid payment channel label. Card numbers are not stored.")
    subscription = _subscription_for(organization)
    subscription.payment_method = method
    subscription.save(update_fields=["payment_method", "updated_at"])
    return JsonResponse(_subscription_json(organization, subscription))


def _notification_json(notification):
    return {"id": str(notification.pk), "type": notification.type, "category": notification.category,
            "title": notification.title, "message": notification.message,
            "customerId": str(notification.customer_id) if notification.customer_id else "",
            "read": notification.is_read, "timestamp": timezone.localtime(notification.created_at).strftime("%d %b %Y %H:%M")}


def _ensure_notifications(organization):
    entries = LedgerEntry.objects.filter(organization=organization, status="Posted").select_related("customer")
    for entry in entries:
        if entry.entry_type == LedgerEntry.SALE:
            category, kind, title = "Credit Alerts", "info", "Credit sale posted"
            message = f"Invoice {entry.reference} for {entry.customer.business_name} was posted for {entry.debit:.2f}."
        elif entry.entry_type == LedgerEntry.PAYMENT:
            category, kind, title = "Payments", "success", "Payment received"
            message = f"Receipt {entry.reference} for {entry.customer.business_name} was posted for {entry.credit:.2f}."
        else:
            category, kind, title = "Credit Alerts", "warning", "Ledger adjustment posted"
            message = f"{entry.reference} was posted for {entry.customer.business_name}. {entry.details.get('reason', '')}"
        OrganizationNotification.objects.get_or_create(organization=organization, reference_key=f"ledger:{entry.pk}",
            defaults={"type": kind, "category": category, "title": title, "message": message[:1000], "customer": entry.customer})
    app_settings = {**DEFAULT_ORG_SETTINGS, **(organization.app_settings or {})}
    if app_settings["creditThresholdAlerts"]:
        for customer in Customer.objects.filter(organization=organization, is_active=True, credit_limit__gt=0):
            balance = _customer_balance(customer)["balance"]
            if balance >= customer.credit_limit * Decimal(str(app_settings["warningThresholdPercent"])) / Decimal("100"):
                OrganizationNotification.objects.get_or_create(organization=organization, reference_key=f"credit:{customer.pk}",
                    defaults={"type": "warning", "category": "Credit Alerts", "title": "Customer credit threshold reached",
                              "message": f"{customer.business_name} is using {balance:.2f} of a {customer.credit_limit:.2f} credit limit.", "customer": customer})
    today = timezone.localdate()
    overdue_cutoff = today - timedelta(days=int(app_settings.get("gracePeriodDays", 3)))
    for invoice in _invoice_summaries(organization):
        if invoice.get("dueDate") and invoice["dueDate"] < overdue_cutoff.isoformat() and invoice["remainingBalance"] > 0:
            OrganizationNotification.objects.get_or_create(organization=organization, reference_key=f"overdue:{invoice['id']}",
                defaults={"type": "danger", "category": "Overdue", "title": "Invoice is overdue",
                          "message": f"Invoice {invoice['id']} for {invoice['customerName']} has an overdue balance of {invoice['remainingBalance']:.2f}.",
                          "customer_id": invoice["customerId"]})
    for customer in Customer.objects.filter(organization=organization, is_active=True, is_suspended=True):
        OrganizationNotification.objects.get_or_create(organization=organization, reference_key=f"suspended:{customer.pk}",
            defaults={"type": "warning", "category": "Overdue", "title": "Customer credit facility suspended",
                      "message": f"Credit sales are blocked for {customer.business_name} until the account is reactivated.", "customer": customer})
    for record in SubscriptionBillingRecord.objects.filter(organization=organization):
        OrganizationNotification.objects.get_or_create(organization=organization, reference_key=f"billing:{record.pk}",
            defaults={"type": "success" if record.status == "Successful" else "warning",
                      "category": "Subscription & Billing", "title": f"Subscription billing {record.status.lower()}",
                      "message": f"{record.plan_name}: {record.amount:.2f} NGN ({record.reference})."})


@login_required
@require_http_methods(["GET", "PATCH", "POST"])
def notifications_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding first.", 409)
    if request.method == "GET":
        _ensure_notifications(organization)
        rows = OrganizationNotification.objects.filter(organization=organization).select_related("customer")[:500]
        return JsonResponse([_notification_json(item) for item in rows], safe=False)
    payload, error = _read_json_payload(request)
    if error:
        return error
    if request.method == "POST":
        OrganizationNotification.objects.filter(organization=organization, is_read=False).update(is_read=True)
        return JsonResponse({"updated": True})
    try:
        notification = OrganizationNotification.objects.get(organization=organization, pk=int(payload.get("id")))
    except (TypeError, ValueError, OrganizationNotification.DoesNotExist):
        return _inventory_error("Notification not found.", 404)
    if not isinstance(payload.get("read"), bool):
        return _inventory_error("Read state must be true or false.")
    notification.is_read = payload["read"]
    notification.save(update_fields=["is_read"])
    return JsonResponse(_notification_json(notification))


def _fits_decimal(value, max_digits, decimal_places):
    if not value.is_finite() or value < 0:
        return False
    normalized = value.normalize()
    digits = len(normalized.as_tuple().digits)
    exponent = normalized.as_tuple().exponent
    integer_digits = max(0, digits + exponent)
    fractional_digits = max(0, -exponent)
    return integer_digits <= max_digits - decimal_places and fractional_digits <= decimal_places


@login_required
@require_http_methods(["GET", "POST"])
def inventory_products_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before managing inventory.", 409)
    denied = _permission_denied(request, "inventory")
    if denied:
        return denied
    if request.method == "GET":
        products = InventoryProduct.objects.filter(organization=organization, is_active=True)
        return JsonResponse([_inventory_product_json(product) for product in products], safe=False)
    payload, error = _read_json_payload(request)
    if error:
        return error
    name = str(payload.get("name", "")).strip()
    sku = str(payload.get("sku", "")).strip().upper()
    category = str(payload.get("category", "General Goods")).strip() or "General Goods"
    supplier = str(payload.get("supplier", "")).strip()
    description = str(payload.get("description", "")).strip()
    unit = str(payload.get("unit", "Units")).strip() or "Units"
    try:
        quantity = Decimal(str(payload.get("quantity", 0)))
        threshold = Decimal(str(payload.get("low_stock_threshold", 0)))
        selling_price = Decimal(str(payload.get("selling_price", 0)))
        cost_price = Decimal(str(payload.get("cost_price", 0)))
    except Exception:
        return _inventory_error("Quantity, threshold, and prices must be valid numbers.")
    if not 1 <= len(name) <= 200 or len(sku) > 80 or len(category) > 120 or len(supplier) > 200 or len(description) > 500 or len(unit) > 40:
        return _inventory_error("One or more product fields exceed their allowed length or are missing.")
    if not all((_fits_decimal(quantity, 14, 3), _fits_decimal(threshold, 14, 3), _fits_decimal(selling_price, 14, 2), _fits_decimal(cost_price, 14, 2))):
        return _inventory_error("Stock quantities and prices must be nonnegative and within supported precision limits.")
    if sku and InventoryProduct.objects.filter(organization=organization, sku__iexact=sku).exists():
        return _inventory_error("A product with this SKU already exists in your inventory.")
    with transaction.atomic():
        product = InventoryProduct.objects.create(organization=organization, name=name, sku=sku, category=category, supplier=supplier, description=description, unit=unit, quantity=quantity, low_stock_threshold=threshold, selling_price=selling_price, cost_price=cost_price)
        if quantity:
            StockMovement.objects.create(product=product, organization=organization, movement_type="initial", quantity=quantity, previous_quantity=0, new_quantity=quantity, note="Initial stock on product creation", actor_name=request.user.get_full_name() or request.user.email)
    return JsonResponse(_inventory_product_json(product), status=201)


@login_required
@require_http_methods(["GET"])
def inventory_stock_alerts_api(request, status):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before managing inventory.", 409)
    denied = _permission_denied(request, "inventory")
    if denied:
        return denied
    products = InventoryProduct.objects.filter(organization=organization, is_active=True)
    if status == "low-stock":
        products = products.filter(quantity__gt=0, quantity__lte=F("low_stock_threshold"))
    else:
        products = products.filter(quantity__lte=0)
    return JsonResponse([_inventory_product_json(product) for product in products], safe=False)


@login_required
@require_http_methods(["GET", "PATCH", "DELETE"])
def inventory_product_detail_api(request, product_id):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before managing inventory.", 409)
    denied = _permission_denied(request, "inventory")
    if denied:
        return denied
    product = InventoryProduct.objects.filter(organization=organization, pk=product_id, is_active=True).first()
    if product is None:
        return _inventory_error("Product was not found in this organization.", 404)
    if request.method == "GET":
        return JsonResponse(_inventory_product_json(product))
    if request.method == "DELETE":
        product.is_active = False
        product.save(update_fields=["is_active", "updated_at"])
        return JsonResponse({"id": product.pk, "archived": True})
    payload, error = _read_json_payload(request)
    if error:
        return error
    fields = {"name": (200, True), "sku": (80, False), "category": (120, False), "supplier": (200, False), "description": (500, False), "unit": (40, False)}
    for field, (max_len, required) in fields.items():
        if field in payload:
            value = str(payload[field]).strip()
            if (required and not value) or len(value) > max_len:
                return _inventory_error(f"Enter a valid {field.replace('_', ' ')} (maximum {max_len} characters).")
            setattr(product, field, value.upper() if field == "sku" else value)
    if "sku" in payload and product.sku and InventoryProduct.objects.filter(organization=organization, sku__iexact=product.sku, is_active=True).exclude(pk=product.pk).exists():
        return _inventory_error("A product with this SKU already exists in your inventory.")
    for field in ("selling_price", "cost_price", "low_stock_threshold"):
        if field in payload:
            try:
                value = Decimal(str(payload[field]))
            except Exception:
                return _inventory_error(f"{field.replace('_', ' ').capitalize()} must be a valid number.")
            places = 3 if field == "low_stock_threshold" else 2
            if not _fits_decimal(value, 14, places):
                return _inventory_error(f"{field.replace('_', ' ').capitalize()} must be nonnegative and within supported precision limits.")
            setattr(product, field, value)
    product.save()
    return JsonResponse(_inventory_product_json(product))


@login_required
@require_http_methods(["POST"])
def inventory_stock_api(request, product_id, movement):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before managing inventory.", 409)
    denied = _permission_denied(request, "inventory")
    if denied:
        return denied
    payload, error = _read_json_payload(request)
    if error:
        return error
    try:
        amount = Decimal(str(payload.get("quantity", "")))
    except Exception:
        return _inventory_error("Enter a valid stock quantity greater than zero.")
    if not _fits_decimal(amount, 14, 3) or amount == 0:
        return _inventory_error("Enter a valid stock quantity greater than zero.")
    note = str(payload.get("note", "")).strip()
    if len(note) > 300:
        return _inventory_error("Stock movement note must be no longer than 300 characters.")
    with transaction.atomic():
        product = InventoryProduct.objects.select_for_update().filter(organization=organization, pk=product_id, is_active=True).first()
        if product is None:
            return _inventory_error("Product was not found in this organization.", 404)
        previous = product.quantity
        new_quantity = previous + amount if movement == "add" else previous - amount
        if new_quantity < 0:
            return _inventory_error(f"Insufficient stock. Available quantity: {previous}.")
        product.quantity = new_quantity
        product.save(update_fields=["quantity", "updated_at"])
        StockMovement.objects.create(product=product, organization=organization, movement_type=movement, quantity=amount, previous_quantity=previous, new_quantity=new_quantity, note=note or ("Restocked inventory" if movement == "add" else "Stock dispatched / removed"), actor_name=request.user.get_full_name() or request.user.email)
    return JsonResponse(_inventory_product_json(product))


@login_required
@require_http_methods(["GET"])
def inventory_product_history_api(request, product_id):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before managing inventory.", 409)
    denied = _permission_denied(request, "inventory")
    if denied:
        return denied
    product = InventoryProduct.objects.filter(organization=organization, pk=product_id).first()
    if product is None:
        return _inventory_error("Product was not found in this organization.", 404)
    history = [{"id": row.pk, "type": row.movement_type, "change": float(row.quantity) * (-1 if row.movement_type == "remove" else 1), "previous_qty": float(row.previous_quantity), "new_qty": float(row.new_quantity), "note": row.note, "date": row.created_at.isoformat(), "actor": row.actor_name} for row in product.stock_movements.all()]
    return JsonResponse(history, safe=False)


def _customer_balance(customer, today=None):
    today = today or timezone.localdate()
    entries = list(LedgerEntry.objects.filter(organization_id=customer.organization_id, customer=customer, status="Posted"))
    sales = sum((e.debit for e in entries if e.entry_type == LedgerEntry.SALE), Decimal("0"))
    payments = sum((e.credit for e in entries if e.entry_type == LedgerEntry.PAYMENT), Decimal("0"))
    reversed_payments = sum((e.debit for e in entries if e.entry_type == LedgerEntry.ADJUSTMENT and e.details.get("direction") == "DEBIT_INCREASE_DEBT"), Decimal("0"))
    payments = max(Decimal("0"), payments - reversed_payments)
    balance = max(Decimal("0"), sum((e.debit - e.credit for e in entries), Decimal("0")))
    grace_days = int((customer.organization.app_settings or {}).get("gracePeriodDays", 3))
    overdue_cutoff = today - timedelta(days=grace_days)
    overdue = sum((Decimal(str(invoice["remainingBalance"])) for invoice in _invoice_summaries(customer.organization, customer.pk) if invoice.get("dueDate") and invoice["dueDate"] < overdue_cutoff.isoformat()), Decimal("0"))
    overdue = min(balance, overdue)
    if customer.is_suspended:
        status = "Suspended"
    elif balance > customer.credit_limit:
        status = "Credit Exceeded"
    elif overdue:
        status = "Overdue"
    elif customer.credit_limit and balance * 100 >= customer.credit_limit * int((customer.organization.app_settings or {}).get("warningThresholdPercent", 80)):
        status = "Approaching Limit"
    else:
        status = "Active"
    latest = entries[0].posted_at.date().isoformat() if entries else customer.created_at.date().isoformat()
    return {"sales": sales, "payments": payments, "balance": balance, "overdue": overdue, "status": status, "last_date": latest}


def _customer_json(customer):
    snapshot = _customer_balance(customer)
    return {"id": str(customer.pk), "fullName": customer.full_name, "businessName": customer.business_name, "phone": customer.phone, "email": customer.email, "address": customer.address, "notes": customer.notes, "creditLimit": float(customer.credit_limit), "creditTerms": customer.credit_terms, "totalPurchases": float(snapshot["sales"]), "totalPayments": float(snapshot["payments"]), "outstandingBalance": float(snapshot["balance"]), "overdueAmount": float(snapshot["overdue"]), "status": snapshot["status"], "lastTransactionDate": snapshot["last_date"]}


def _customer_payload(payload, existing=None, organization=None):
    settings_data = {**DEFAULT_ORG_SETTINGS, **(organization.app_settings or {})} if organization else DEFAULT_ORG_SETTINGS
    values = {
        "full_name": str(payload.get("fullName", payload.get("full_name", existing.full_name if existing else ""))).strip(),
        "business_name": str(payload.get("businessName", payload.get("business_name", existing.business_name if existing else ""))).strip(),
        "phone": str(payload.get("phone", existing.phone if existing else "")).strip(),
        "email": str(payload.get("email", existing.email if existing else "")).strip().lower(),
        "address": str(payload.get("address", existing.address if existing else "")).strip(),
        "notes": str(payload.get("notes", existing.notes if existing else "")).strip(),
    }
    try:
        limit = Decimal(str(payload.get("creditLimit", payload.get("credit_limit", existing.credit_limit if existing else settings_data["defaultCreditLimit"]))))
        terms = int(payload.get("creditTerms", payload.get("credit_terms", existing.credit_terms if existing else (organization.default_credit_terms if organization else 14))))
    except Exception:
        return None, _inventory_error("Credit limit and credit terms must be valid numbers.")
    if not 3 <= len(values["full_name"]) <= 150 or not 3 <= len(values["business_name"]) <= 200:
        return None, _inventory_error("Enter a contact name and business name between 3 and their maximum lengths.")
    if len(values["phone"]) > 32 or len(re.sub(r"\D", "", values["phone"])) < 7 or re.search(r"[^0-9+().\-\s]", values["phone"]):
        return None, _inventory_error("Enter a valid customer phone number.")
    if len(values["email"]) > 254:
        return None, _inventory_error("Customer email must be no longer than 254 characters.")
    if values["email"]:
        try:
            validate_email(values["email"])
        except ValidationError:
            return None, _inventory_error("Enter a valid customer email address.")
    if len(values["address"]) > 300 or len(values["notes"]) > 1000:
        return None, _inventory_error("Customer address or notes are too long.")
    if not _fits_decimal(limit, 14, 2) or terms not in {7, 14, 30, 45, 60}:
        return None, _inventory_error("Credit limit must be nonnegative and terms must be 7, 14, 30, 45, or 60 days.")
    values["credit_limit"] = limit
    values["credit_terms"] = terms
    return values, None


@login_required
@require_http_methods(["GET", "POST"])
def customers_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before managing customers.", 409)
    denied = _permission_denied(request, "customers" if request.method == "GET" else "credit_limits")
    if denied:
        return denied
    if request.method == "GET":
        customers = Customer.objects.filter(organization=organization, is_active=True)
        return JsonResponse([_customer_json(customer) for customer in customers], safe=False)
    payload, error = _read_json_payload(request)
    if error:
        return error
    values, error = _customer_payload(payload, organization=organization)
    if error:
        return error
    _subscription_for(organization)
    with transaction.atomic():
        subscription = OrganizationSubscription.objects.select_for_update().get(organization=organization)
        current_customers = Customer.objects.filter(organization=organization, is_active=True).count()
        if subscription.status in {"expired", "cancelled"} or (subscription.customer_limit is not None and current_customers >= subscription.customer_limit):
            return _inventory_error("The organization plan does not allow additional customers. Renew or upgrade the subscription first.", 409)
        customer = Customer.objects.create(organization=organization, **values)
    return JsonResponse(_customer_json(customer), status=201)


@login_required
@require_http_methods(["GET", "PUT", "PATCH", "DELETE"])
def customer_detail_api(request, customer_id):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before managing customers.", 409)
    denied = _permission_denied(request, "customers" if request.method == "GET" else "credit_limits")
    if denied:
        return denied
    customer = Customer.objects.filter(organization=organization, pk=customer_id, is_active=True).first()
    if customer is None:
        return _inventory_error("Customer was not found in this organization.", 404)
    if request.method == "GET":
        return JsonResponse(_customer_json(customer))
    if request.method == "DELETE":
        customer.is_active = False
        customer.save(update_fields=["is_active"])
        return JsonResponse({"id": str(customer.pk), "archived": True})
    payload, error = _read_json_payload(request)
    if error:
        return error
    if "is_suspended" in payload:
        if not isinstance(payload["is_suspended"], bool):
            return _inventory_error("Suspension status must be true or false.")
        customer.is_suspended = bool(payload["is_suspended"])
        customer.save(update_fields=["is_suspended"])
    else:
        values, error = _customer_payload(payload, customer, organization)
        if error:
            return error
        for key, value in values.items():
            setattr(customer, key, value)
        customer.save()
    return JsonResponse(_customer_json(customer))


def _invoice_summaries(organization, customer_id=None):
    sales = LedgerEntry.objects.filter(organization=organization, entry_type=LedgerEntry.SALE, status="Posted").select_related("customer")
    if customer_id:
        sales = sales.filter(customer_id=customer_id)
    entries = list(sales)
    paid_by_invoice = {}
    for payment in LedgerEntry.objects.filter(organization=organization, entry_type__in=(LedgerEntry.PAYMENT, LedgerEntry.ADJUSTMENT), status="Posted"):
        for allocation in payment.details.get("allocations", []):
            key = str(allocation.get("invoiceId", ""))
            paid_by_invoice[key] = paid_by_invoice.get(key, Decimal("0")) + Decimal(str(allocation.get("amount", 0)))
    invoices = []
    for entry in entries:
        invoice = dict(entry.details.get("invoice", {}))
        if not invoice:
            continue
        paid = min(entry.debit, max(Decimal("0"), paid_by_invoice.get(str(invoice["id"]), Decimal("0"))))
        remaining = max(Decimal("0"), entry.debit - paid)
        grace_days = int((organization.app_settings or {}).get("gracePeriodDays", 3))
        is_overdue = bool(remaining and entry.due_date and entry.due_date < timezone.localdate() - timedelta(days=grace_days))
        invoice.update({"customerId": str(entry.customer_id), "customerName": entry.customer.business_name, "owingSince": timezone.localtime(entry.posted_at).isoformat(), "totalAmount": float(entry.debit), "amountPaid": float(paid), "remainingBalance": float(remaining), "status": "Paid" if remaining == 0 else "Overdue" if is_overdue else "Partially Paid" if paid else "Unpaid"})
        invoices.append(invoice)
    return invoices


def _send_customer_email(customer, subject, body):
    if not customer.email:
        return False
    if settings.EMAIL_BACKEND == "django.core.mail.backends.console.EmailBackend":
        logger.warning("Customer email not delivered to %s because EMAIL_BACKEND is the console backend.", customer.email)
        return False
    try:
        return send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [customer.email], fail_silently=False) == 1
    except Exception:
        logger.exception("Could not deliver customer email to %s.", customer.email)
        return False


def _format_email_amount(amount, currency):
    return f"{currency} {Decimal(str(amount)):,.2f}"


def _send_customer_invoice_reminder(organization, customer, invoices, today=None):
    today = today or timezone.localdate()
    lines = []
    total_due = Decimal("0")
    for invoice in invoices:
        due = date.fromisoformat(invoice["dueDate"])
        remaining = Decimal(str(invoice["remainingBalance"]))
        total_due += remaining
        if due < today:
            timing = f"{(today - due).days} day(s) overdue"
        elif due == today:
            timing = "due today"
        else:
            timing = f"due in {(due - today).days} day(s)"
        lines.append(
            f"• Invoice {invoice['id']}: {_format_email_amount(remaining, organization.currency)} outstanding; "
            f"due {due.isoformat()} ({timing})."
        )
    if not lines:
        return False
    subject = f"Payment reminder from {organization.name}"
    body = (
        f"Hello {customer.full_name},\n\n"
        f"This is a friendly reminder that your account with {organization.name} has an outstanding balance.\n\n"
        + "\n".join(lines)
        + f"\n\nTotal outstanding across these invoices: {_format_email_amount(total_due, organization.currency)}.\n"
        f"Please contact {organization.name} at {organization.phone} or {organization.email} if you have already paid or need to discuss your account.\n\n"
        "Thank you.\n"
        f"{organization.name}"
    )
    return _send_customer_email(customer, subject, body)


def _send_customer_payment_thank_you(organization, customer, invoice_ids, total_paid, remaining_balance):
    invoice_list = ", ".join(str(invoice_id) for invoice_id in invoice_ids)
    subject = f"Thank you for completing payment — {organization.name}"
    body = (
        f"Hello {customer.full_name},\n\n"
        f"Thank you for completing payment for invoice(s) {invoice_list} with {organization.name}.\n"
        f"Payment received: {_format_email_amount(total_paid, organization.currency)}.\n"
        f"Remaining account balance: {_format_email_amount(remaining_balance, organization.currency)}.\n\n"
        "Your payment has been recorded. Please keep this email for your records.\n\n"
        f"Thank you,\n{organization.name}"
    )
    return _send_customer_email(customer, subject, body)


def _ledger_json(entry):
    return {"id": str(entry.pk), "date": entry.posted_at.date().isoformat(), "customerId": str(entry.customer_id), "customerName": entry.customer.business_name, "description": entry.description, "type": entry.get_entry_type_display(), "debit": float(entry.debit), "credit": float(entry.credit), "reference": entry.reference, "originalTxnRef": entry.details.get("original_reference"), "recordedBy": entry.details.get("recorded_by", ""), "reason": entry.details.get("reason", ""), "status": entry.status}


@login_required
@require_http_methods(["GET", "POST"])
def credit_sales_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before recording credit sales.", 409)
    if request.method == "POST":
        denied = _permission_denied(request, "credit_sales")
        if denied:
            return denied
    if request.method == "GET":
        return JsonResponse(_invoice_summaries(organization), safe=False)
    payload, error = _read_json_payload(request)
    if error:
        return error
    try:
        customer_id = int(payload.get("customerId"))
    except (TypeError, ValueError):
        return _inventory_error("Select a valid customer.")
    customer = Customer.objects.filter(organization=organization, pk=customer_id, is_active=True).first()
    if customer is None:
        return _inventory_error("Select an active customer in this organization.")
    if customer.is_suspended:
        return _inventory_error("Credit sales are disabled for this suspended customer.")
    try:
        sale_date = date.fromisoformat(str(payload.get("saleDate", "")))
        due_date = date.fromisoformat(str(payload.get("dueDate", "")))
    except ValueError:
        return _inventory_error("Enter valid sale and due dates.")
    if sale_date > timezone.localdate() or due_date < sale_date:
        return _inventory_error("Sale date cannot be in the future and due date must be on or after sale date.")
    raw_items = payload.get("items", [])
    if not isinstance(raw_items, list) or not raw_items or len(raw_items) > 100:
        return _inventory_error("A credit sale must have between 1 and 100 line items.")
    items, total = [], Decimal("0")
    for row in raw_items:
        if not isinstance(row, dict):
            return _inventory_error("Each sale line must be an object.")
        description = str(row.get("description", "")).strip()
        try:
            quantity = Decimal(str(row.get("qty", 0)))
            unit_price = Decimal(str(row.get("unitPrice", 0)))
        except Exception:
            return _inventory_error("Sale quantities and prices must be valid numbers.")
        if not description or len(description) > 200 or not _fits_decimal(quantity, 10, 3) or quantity == 0 or not _fits_decimal(unit_price, 14, 2):
            return _inventory_error("Each sale line needs a description, positive quantity, and nonnegative price within limits.")
        line_total = (quantity * unit_price).quantize(Decimal("0.01"))
        total += line_total
        items.append({"description": description, "qty": float(quantity), "unitPrice": float(unit_price), "total": float(line_total)})
    if total <= 0 or not _fits_decimal(total, 14, 2):
        return _inventory_error("Credit sale total must be greater than zero and within supported limits.")
    with transaction.atomic():
        customer = Customer.objects.select_for_update().get(pk=customer.pk, organization=organization)
        snapshot = _customer_balance(customer)
        app_settings = {**DEFAULT_ORG_SETTINGS, **(organization.app_settings or {})}
        if app_settings["blockOnExceedLimit"] and snapshot["balance"] + total > customer.credit_limit:
            return _inventory_error("This sale would exceed the customer's credit limit.", 409)
        invoice_id = str(app_settings["invoicePrefix"]) + "-" + secrets.token_hex(5).upper()
        sale_ref = str(payload.get("saleRef", "")).strip()[:40] or "CS-" + secrets.token_hex(4).upper()
        existing = payload.get("invoiceId")
        if existing:
            invoice_id = str(existing).strip()[:40]
        if not invoice_id or LedgerEntry.objects.filter(organization=organization, reference=invoice_id).exists():
            return _inventory_error("That invoice number is already in use or invalid. Choose a different invoice number.", 409)
        details = {"invoice": {"id": invoice_id, "saleRef": sale_ref, "issueDate": sale_date.isoformat(), "dueDate": due_date.isoformat(), "items": items, "totalAmount": float(total), "amountPaid": 0, "remainingBalance": float(total), "status": "Unpaid", "notes": str(payload.get("notes", ""))[:1000]}, "recorded_by": request.user.email}
        entry = LedgerEntry.objects.create(organization=organization, customer=customer, reference=invoice_id, entry_type=LedgerEntry.SALE, description=f"Credit sale {sale_ref}", debit=total, due_date=due_date, posted_at=timezone.make_aware(timezone.datetime.combine(sale_date, timezone.datetime.min.time())), details=details)
        reminder_time = timezone.now()
        InvoiceReminder.objects.create(
            organization=organization, customer=customer, invoice_id=invoice_id,
            owing_since=entry.posted_at,
            next_reminder_at=entry.posted_at + timedelta(days=7),
        )
    invoice = next(item for item in _invoice_summaries(organization, customer.pk) if item["id"] == invoice_id)
    return JsonResponse({"invoice": invoice, "transaction": _ledger_json(entry), "customer": _customer_json(customer)}, status=201)


@login_required
@require_http_methods(["GET", "POST"])
def payments_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before recording payments.", 409)
    if request.method == "POST":
        denied = _permission_denied(request, "payments")
        if denied:
            return denied
    if request.method == "GET":
        rows = LedgerEntry.objects.filter(organization=organization, entry_type=LedgerEntry.PAYMENT, status="Posted").select_related("customer")
        return JsonResponse([entry.details.get("payment", {}) for entry in rows], safe=False)
    payload, error = _read_json_payload(request)
    if error:
        return error
    try:
        amount = Decimal(str(payload.get("amount", "")))
        payment_date = date.fromisoformat(str(payload.get("date", "")))
    except Exception:
        return _inventory_error("Enter a valid payment amount and date.")
    if not _fits_decimal(amount, 14, 2) or amount == 0 or payment_date > timezone.localdate():
        return _inventory_error("Payment amount must be positive, supported, and dated no later than today.")
    payment_recorded_at = timezone.now()
    completed_invoice_ids = []
    with transaction.atomic():
        try:
            customer_id = int(payload.get("customerId"))
        except (TypeError, ValueError):
            return _inventory_error("Select a valid customer.")
        customer = Customer.objects.select_for_update().filter(organization=organization, pk=customer_id, is_active=True).first()
        if customer is None:
            return _inventory_error("Select an active customer in this organization.")
        snapshot = _customer_balance(customer)
        if amount > snapshot["balance"]:
            return _inventory_error("Payment cannot exceed the customer's outstanding balance.", 409)
        invoices = _invoice_summaries(organization, customer.pk)
        invoices_before = {str(invoice["id"]): invoice for invoice in invoices}
        invoice_id = str(payload.get("invoiceId", "")).strip()
        eligible_invoices = [i for i in invoices if i["issueDate"] <= payment_date.isoformat()]
        invoice_rows = [i for i in eligible_invoices if i["id"] == invoice_id] if invoice_id else sorted(eligible_invoices, key=lambda i: i["issueDate"])
        remaining_to_allocate = amount
        allocations = []
        for invoice in invoice_rows:
            available = Decimal(str(invoice["remainingBalance"]))
            applied = min(available, remaining_to_allocate)
            if applied > 0:
                allocations.append({"invoiceId": invoice["id"], "amount": float(applied)})
                remaining_to_allocate -= applied
            if remaining_to_allocate <= 0:
                break
        if invoice_id and (not invoice_rows or remaining_to_allocate > 0):
            return _inventory_error("Selected invoice was not found or payment exceeds its remaining balance.", 409)
        if remaining_to_allocate > 0:
            return _inventory_error("Payment amount exceeds the customer's unpaid invoices.", 409)
        receipt = "RCP-" + secrets.token_hex(5).upper()
        method = str(payload.get("method", "Bank Transfer")).strip()
        accepted_methods = (organization.app_settings or {}).get("paymentMethods", DEFAULT_ORG_SETTINGS["paymentMethods"])
        if method not in accepted_methods:
            return _inventory_error("Choose one of the organization’s accepted payment methods.")
        external_reference = str(payload.get("reference", "")).strip()
        if not external_reference or len(external_reference) > 80:
            return _inventory_error("Enter a payment reference up to 80 characters.")
        notes = str(payload.get("notes", "")).strip()[:1000]
        payment_info = {"id": "PAY-" + secrets.token_hex(5).upper(), "receiptNo": receipt, "customerId": str(customer.pk), "customerName": customer.business_name, "invoiceId": invoice_id or "GENERAL-BALANCE", "date": payment_date.isoformat(), "previousBalance": float(snapshot["balance"]), "amount": float(amount), "remainingBalance": float(snapshot["balance"] - amount), "method": method, "reference": external_reference, "notes": notes, "recordedBy": request.user.get_full_name() or request.user.email}
        entry = LedgerEntry.objects.create(organization=organization, customer=customer, reference=receipt, entry_type=LedgerEntry.PAYMENT, description=f"Payment received ({method})", credit=amount, posted_at=timezone.make_aware(timezone.datetime.combine(payment_date, timezone.datetime.min.time())), details={"payment": payment_info, "allocations": allocations, "recorded_by": request.user.email})
        invoices_after = {str(invoice["id"]): invoice for invoice in _invoice_summaries(organization, customer.pk)}
        for allocation in allocations:
            allocated_invoice_id = str(allocation["invoiceId"])
            invoice_after = invoices_after.get(allocated_invoice_id)
            if invoice_after is None:
                continue
            previous = invoices_before.get(allocated_invoice_id, {})
            remaining = Decimal(str(invoice_after["remainingBalance"]))
            reminder, _ = InvoiceReminder.objects.get_or_create(
                organization=organization,
                invoice_id=allocated_invoice_id,
                defaults={
                    "customer": customer,
                    "owing_since": datetime.fromisoformat(invoice_after["owingSince"]),
                    "next_reminder_at": datetime.fromisoformat(invoice_after["owingSince"]) + timedelta(days=7),
                    "is_active": remaining > 0,
                    "completed_at": None if remaining > 0 else payment_recorded_at,
                },
            )
            if remaining == 0:
                reminder.is_active = False
                reminder.completed_at = reminder.completed_at or payment_recorded_at
                if Decimal(str(previous.get("remainingBalance", 0))) > 0 and reminder.thank_you_sent_at is None:
                    completed_invoice_ids.append(allocated_invoice_id)
            else:
                reminder.is_active = True
                reminder.completed_at = None
            reminder.save(update_fields=["is_active", "completed_at", "next_reminder_at", "updated_at"])

    if completed_invoice_ids and customer.email:
        completed_rows = [invoices_after[invoice_id] for invoice_id in completed_invoice_ids if invoice_id in invoices_after]
        paid_total = sum((Decimal(str(invoice["amountPaid"])) for invoice in completed_rows), Decimal("0"))
        current_balance = _customer_balance(customer)["balance"]
        if completed_rows and _send_customer_payment_thank_you(
            organization, customer, completed_invoice_ids, paid_total, current_balance
        ):
            InvoiceReminder.objects.filter(
                organization=organization, invoice_id__in=completed_invoice_ids, thank_you_sent_at__isnull=True
            ).update(thank_you_sent_at=timezone.now())
    return JsonResponse({"payment": payment_info, "transaction": _ledger_json(entry), "customer": _customer_json(customer)}, status=201)


@login_required
@require_http_methods(["GET"])
def transactions_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before viewing transactions.", 409)
    entries = LedgerEntry.objects.filter(organization=organization, status="Posted").select_related("customer")
    return JsonResponse([_ledger_json(entry) for entry in entries], safe=False)


@login_required
@require_http_methods(["POST"])
def transaction_adjustment_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before posting ledger adjustments.", 409)
    denied = _permission_denied(request, "adjustments")
    if denied:
        return denied
    payload, error = _read_json_payload(request)
    if error:
        return error
    try:
        original_id = int(payload.get("originalTxnId"))
        amount = Decimal(str(payload.get("amount", "")))
    except Exception:
        return _inventory_error("Choose a valid original ledger entry and adjustment amount.")
    direction = str(payload.get("direction", ""))
    reason = str(payload.get("reason", "")).strip()
    if direction not in {"CREDIT_REDUCE_DEBT", "DEBIT_INCREASE_DEBT"}:
        return _inventory_error("Choose a valid adjustment direction.")
    require_reason = (organization.app_settings or {}).get("requireReversalReason", True)
    if (require_reason and not 6 <= len(reason) <= 1000) or (not require_reason and len(reason) > 1000):
        return _inventory_error("Provide an audit reason between 6 and 1,000 characters.")
    if not reason:
        reason = "No reason supplied (organization policy permits this)."
    if not _fits_decimal(amount, 14, 2) or amount == 0:
        return _inventory_error("Adjustment amount must be positive and within supported precision limits.")

    with transaction.atomic():
        original = LedgerEntry.objects.select_for_update().select_related("customer").filter(organization=organization, pk=original_id, status="Posted").first()
        if original is None:
            return _inventory_error("Original posted transaction was not found in this organization.", 404)
        if original.entry_type not in {LedgerEntry.SALE, LedgerEntry.PAYMENT}:
            return _inventory_error("Only original credit sales or payments can be adjusted.")
        expected_direction = "CREDIT_REDUCE_DEBT" if original.entry_type == LedgerEntry.SALE else "DEBIT_INCREASE_DEBT"
        if direction != expected_direction:
            return _inventory_error("Adjustment direction must compensate the selected original entry.")

        previous_adjustments = list(LedgerEntry.objects.select_for_update().filter(
            organization=organization,
            entry_type=LedgerEntry.ADJUSTMENT,
            status="Posted",
            details__original_entry_id=str(original.pk),
        ))
        already_adjusted = sum((entry.debit + entry.credit for entry in previous_adjustments), Decimal("0"))
        remaining_original = max(Decimal("0"), original.debit + original.credit - already_adjusted)
        if amount > remaining_original:
            return _inventory_error(f"Adjustment exceeds the original entry's unadjusted amount ({remaining_original}).", 409)

        allocations = []
        if original.entry_type == LedgerEntry.SALE:
            invoice = next((row for row in _invoice_summaries(organization, original.customer_id) if row["id"] == original.reference), None)
            if invoice is None or amount > Decimal(str(invoice["remainingBalance"])):
                remaining_invoice = Decimal(str(invoice["remainingBalance"])) if invoice else Decimal("0")
                return _inventory_error(f"Credit adjustment exceeds the invoice's remaining balance ({remaining_invoice}).", 409)
            allocations.append({"invoiceId": original.reference, "amount": float(amount)})
        else:
            source_allocations = original.details.get("allocations", [])
            reversed_by_invoice = {}
            for adjustment in previous_adjustments:
                for allocation in adjustment.details.get("allocations", []):
                    key = str(allocation.get("invoiceId", ""))
                    reversed_by_invoice[key] = reversed_by_invoice.get(key, Decimal("0")) + Decimal(str(allocation.get("amount", 0)))
            left = amount
            for allocation in source_allocations:
                invoice_id = str(allocation.get("invoiceId", ""))
                original_allocation = Decimal(str(allocation.get("amount", 0)))
                remaining_allocation = max(Decimal("0"), original_allocation + reversed_by_invoice.get(invoice_id, Decimal("0")))
                reversed_amount = min(remaining_allocation, left)
                if reversed_amount:
                    allocations.append({"invoiceId": invoice_id, "amount": float(-reversed_amount)})
                    left -= reversed_amount
                if left <= 0:
                    break
            if left > 0:
                return _inventory_error("This payment no longer has enough unreversed invoice allocation to adjust.", 409)

        customer = Customer.objects.select_for_update().get(pk=original.customer_id, organization=organization)
        if direction == "CREDIT_REDUCE_DEBT":
            balance = _customer_balance(customer)["balance"]
            if amount > balance:
                return _inventory_error("Credit adjustment cannot exceed the customer's current outstanding balance.", 409)
            debit, credit = Decimal("0"), amount
        else:
            debit, credit = amount, Decimal("0")
        reference = "ADJ-" + secrets.token_hex(5).upper()
        entry = LedgerEntry.objects.create(
            organization=organization,
            customer=customer,
            reference=reference,
            entry_type=LedgerEntry.ADJUSTMENT,
            description=f"Compensating adjustment for {original.reference}: {reason}",
            debit=debit,
            credit=credit,
            details={"original_entry_id": str(original.pk), "original_reference": original.reference, "direction": direction, "reason": reason, "recorded_by": request.user.email, "allocations": allocations},
        )
    return JsonResponse(_ledger_json(entry), status=201)


@login_required
def billing_history(request):
    return render(request, "pages/billing-history.html")


@login_required
def credit_sales(request):
    return render(request, "pages/credit-sales.html")


@login_required
def customer_details(request):
    return render(request, "pages/customer-details.html")


@login_required
def customers(request):
    return render(request, "pages/customers.html")


@login_required
def inventory(request):
    organization = Organization.objects.filter(owner=request.user, onboarding_complete=True).first()
    return render(request, "pages/inventory.html", {"inventory_currency": organization.currency if organization else "NGN"})


@login_required
def invoices(request):
    return render(request, "pages/invoices.html")


@login_required
def notifications(request):
    return render(request, "pages/notifications.html")


@login_required
def payments(request):
    return render(request, "pages/payments.html")


@login_required
def pricing(request):
    return render(request, "pages/pricing.html")


@login_required
def reports(request):
    return render(request, "pages/reports.html")


@login_required
def settings_page(request):
    return render(request, "pages/settings.html")


@login_required
def staff(request):
    return render(request, "pages/staff.html")


@login_required
def subscription(request):
    return render(request, "pages/subscription.html")


@login_required
def transactions(request):
    return render(request, "pages/transactions.html")
