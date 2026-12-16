import binascii
import base64
import json
import logging
import re
import secrets
import hashlib
import hmac
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta
from decimal import Decimal
from collections import defaultdict

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login as auth_login, logout as auth_logout
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.decorators import login_required
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.core.mail import send_mail
from django.db import IntegrityError, transaction
from django.db.models import F, Sum
from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils import timezone
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_http_methods
from django.views.decorators.csrf import csrf_exempt

from .models import (AuditEvent, Customer, Expense, InventoryLocation, InventoryLocationStock, InventoryProduct,
                     InvoiceReminder, LedgerEntry, Organization, OrganizationNotification, OrganizationSubscription,
                     StaffMember, StockMovement, StockTransfer, SubscriptionBillingRecord, SupplierInvoice, SupplierPayment,
                     PasswordResetOTP, RecoveryBackupCode, PaymentReminderLog,
                     UserProfile)

logger = logging.getLogger(__name__)


class PaystackRequestError(RuntimeError):
    def __init__(self, message, status_code=None, provider_message=""):
        super().__init__(message)
        self.status_code = status_code
        self.provider_message = provider_message


def _send_resend_email(subject, body, recipient):
    payload = json.dumps({"from": settings.RESEND_FROM_EMAIL, "to": [recipient], "subject": subject, "text": body}).encode()
    request = urllib.request.Request(
        "https://api.resend.com/emails", data=payload,
        headers={
            "Authorization": f"Bearer {settings.RESEND_API_KEY}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "RamzyBalance/1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            response_body = response.read().decode("utf-8", errors="replace")
            if response.status < 200 or response.status >= 300:
                logger.error("Resend email failed: HTTP %s response=%s", response.status, response_body[:2000])
                raise OSError(f"Resend returned HTTP {response.status}")
    except urllib.error.HTTPError as error:
        response_body = error.read().decode("utf-8", errors="replace")
        logger.error("Resend email failed: HTTP %s response=%s", error.code, response_body[:2000])
        raise OSError(f"Resend returned HTTP {error.code}: {response_body[:500]}") from error
    return 1


def _send_application_email(subject, body, recipient):
    if settings.RESEND_API_KEY:
        try:
            return _send_resend_email(subject, body, recipient)
        except Exception:
            logger.exception("HTTPS email delivery failed; attempting SMTP fallback.")
    try:
        return send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [recipient], fail_silently=False)
    except Exception:
        logger.exception("SMTP delivery failed; attempting HTTPS email fallback.")
        if not settings.RESEND_API_KEY:
            raise
        try:
            return _send_resend_email(subject, body, recipient)
        except Exception:
            logger.exception("HTTPS email fallback failed for %s.", recipient)
            raise


@login_required
@require_http_methods(["GET", "PUT", "PATCH", "DELETE"])
def user_profile_api(request):
    profile, _ = UserProfile.objects.get_or_create(user=request.user)
    if request.method == "GET":
        return JsonResponse({"photo": profile.photo_data})
    if request.method == "DELETE":
        profile.photo_data = ""
        profile.save(update_fields=["photo_data", "updated_at"])
        return JsonResponse({"photo": ""})
    payload, error = _read_json_payload(request)
    if error:
        return error
    photo = payload.get("photo", "")
    if not isinstance(photo, str) or len(photo) > 2800000:
        return _inventory_error("Profile photo must be an image no larger than 2 MB.")
    if photo:
        match = re.fullmatch(r"data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)", photo)
        if not match:
            return _inventory_error("Choose a PNG, JPEG, or WebP profile photo.")
        try:
            raw = base64.b64decode(match.group(2), validate=True)
        except binascii.Error:
            return _inventory_error("The profile photo data is invalid.")
        if not raw or len(raw) > 2 * 1024 * 1024:
            return _inventory_error("Profile photo must be no larger than 2 MB.")
    profile.photo_data = photo
    profile.save(update_fields=["photo_data", "updated_at"])
    return JsonResponse({"photo": profile.photo_data})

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
        if request.user.is_superuser:
            return redirect("owner-control")
        membership = StaffMember.objects.select_related("organization").filter(
            user=request.user, is_active=True
        ).first()
        organization = membership.organization if membership else (
            Organization.objects.filter(owner=request.user, onboarding_complete=True).order_by("-created_at").first()
            or Organization.objects.filter(owner=request.user).order_by("-created_at").first()
        )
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
    if request.user.is_authenticated:
        return _returning_home(request)
    return render(request, "public/home.html", {"public_page": "home"})


def public_site(request, page="home"):
    """Public marketing pages, kept separate from the login-protected workspace."""
    allowed = {"home", "features", "pricing", "about", "contact", "faq", "team", "blog"}
    if page not in allowed:
        from django.http import Http404
        raise Http404
    context = {"public_page": page}
    if page == "contact" and request.method == "POST":
        name = str(request.POST.get("name", "")).strip()
        email = str(request.POST.get("email", "")).strip().lower()
        subject = str(request.POST.get("subject", "")).strip()
        message = str(request.POST.get("message", "")).strip()
        context["contact_form"] = {"name": name, "email": email, "subject": subject, "message": message}
        if not name or len(name) > 150 or not subject or len(subject) > 180 or not message or len(message) > 5000:
            context["contact_error"] = "Please complete all fields using the allowed lengths."
        else:
            try:
                validate_email(email)
            except ValidationError:
                context["contact_error"] = "Enter a valid email address so we can reply."
            else:
                try:
                    _send_application_email(
                        f"RamzyBalance contact message: {subject}",
                        f"Name: {name}\nEmail: {email}\n\n{message}",
                        settings.SUPPORT_EMAIL,
                    )
                    context["contact_sent"] = True
                    context["contact_form"] = {}
                except Exception:
                    logger.exception("Public contact form email could not be sent.")
                    context["contact_error"] = "We could not send your message right now. Please email support directly."
    return render(request, f"public/{page}.html", context)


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
    existing_user = User.objects.filter(email__iexact=email).first() if email else None
    # A request can time out after the auth user is created but before its
    # organization is created. Treat that orphaned row as an incomplete
    # registration that can be resumed, rather than showing a false duplicate
    # error on the next attempt.
    incomplete_registration = bool(
        existing_user and not Organization.objects.filter(owner=existing_user).exists()
    )
    email_already_registered = bool(existing_user and not incomplete_registration)
    if email_already_registered:
        errors["email"] = ["An account with this email address already exists. Sign in or use another email."]
    if errors:
        response = JsonResponse(errors, status=400)
        if email_already_registered:
            _remember_account_browser(request, response)
        return response

    first_name, _, last_name = owner_name.partition(" ")
    try:
        with transaction.atomic():
            if existing_user and incomplete_registration:
                user = existing_user
                user.username = email
                user.email = email
                user.first_name = first_name
                user.last_name = last_name
                user.set_password(password)
                user.save(update_fields=["username", "email", "first_name", "last_name", "password"])
            else:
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
        # A concurrent request can still win the uniqueness race, but an
        # organization constraint or another database problem must not be
        # misreported as an email collision.  The old broad catch made every
        # failed registration look like an already-registered account.
        if User.objects.filter(email__iexact=email).exists():
            response = JsonResponse(
                {"email": ["An account with this email address already exists. Sign in or use another email."]},
                status=400,
            )
            return _remember_account_browser(request, response)
        logger.exception("Registration database error for a new account")
        return JsonResponse(
            {"detail": "We could not create the account right now. Please try again in a moment."},
            status=500,
        )

    # Do not make account creation wait for SMTP/HTTPS mail delivery.  Railway
    # can take longer than the browser request timeout to connect to a mail
    # provider; the old synchronous send caused the client to retry, after the
    # account had already been created, producing a misleading duplicate-email
    # error.  Password recovery continues to send through its own flow.
    welcome_email_status = "not_sent"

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

    if user.is_superuser:
        auth_login(request, user)
        request.session.set_expiry(0)
        return _remember_account_browser(request, JsonResponse({
            "authenticated": True,
            "user": {"id": user.pk, "name": user.get_full_name() or user.email,
                     "email": user.email, "role": "Platform Owner", "is_superuser": True,
                     "onboarding_complete": True},
        }))

    membership = StaffMember.objects.select_related("organization").filter(user=user).first()
    if membership and (not membership.is_active or not membership.organization.onboarding_complete):
        return JsonResponse({"detail": "This staff account is inactive or its organization is unavailable."}, status=403)
    organization = membership.organization if membership else (
        Organization.objects.filter(owner=user, onboarding_complete=True).order_by("-created_at").first()
        or Organization.objects.filter(owner=user).order_by("-created_at").first()
    )
    if organization and not organization.is_active:
        return JsonResponse({"detail": "This business account is suspended. Contact platform support."}, status=403)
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
            "is_superuser": False,
            "profile_photo": getattr(getattr(user, "profile", None), "photo_data", ""),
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
@login_required
def recovery_backup_codes_api(request):
    organization = _inventory_org(request)
    if organization is None or request.user.pk != organization.owner_id:
        return _inventory_error("Only the shop owner can manage recovery backup codes.", 403)
    codes = [str(secrets.randbelow(90000000) + 10000000) for _ in range(8)]
    RecoveryBackupCode.objects.filter(user=request.user, used_at__isnull=True).update(used_at=timezone.now())
    RecoveryBackupCode.objects.bulk_create([RecoveryBackupCode(user=request.user, code_hash=make_password(code)) for code in codes])
    return JsonResponse({"codes": codes})


@require_http_methods(["POST"])
def password_reset_request_api(request):
    """Send a single-use four-digit password recovery code without account enumeration."""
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
        from .models import PasswordResetOTP
        reset_code = str(secrets.randbelow(9000) + 1000)
        PasswordResetOTP.objects.filter(user=user, is_used=False).update(is_used=True)
        PasswordResetOTP.objects.create(
            user=user, code_hash=make_password(reset_code),
            expires_at=timezone.now() + timedelta(minutes=10),
        )
        membership = StaffMember.objects.filter(user=user, is_active=True).select_related("organization").first()
        if membership:
            OrganizationNotification.objects.create(
                organization=membership.organization,
                reference_key=f"password-reset-request:{user.pk}:{timezone.now().timestamp()}",
                type="warning",
                category="Account Security",
                title="Password reset request awaiting approval",
                message=f"{user.get_full_name() or user.email} requested a password reset. Verify the request and set a new temporary password from Staff Management.",
            )
        try:
            reset_sent = _send_application_email(
                "Your RamzyBalance password reset code",
                f"Your one-time RamzyBalance password reset code is {reset_code}. It expires in 10 minutes and can be used once.",
                user.email,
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
    """Verify a four-digit recovery code and securely replace the user's password."""
    payload, error = _read_json_payload(request)
    if error:
        return error
    email = str(payload.get("email", "")).strip().lower()
    uid = str(payload.get("uid", "")).strip()
    token = str(payload.get("token", payload.get("code", ""))).strip()
    password = payload.get("new_password", "")
    confirm_password = payload.get("re_new_password", password)
    errors = {}
    if not email:
        errors["email"] = ["Enter the email address for this account."]
    if not token:
        errors["token"] = ["Enter the 4-digit code from your email."]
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
    if user is None or user.email.lower() != email:
        return JsonResponse({"token": ["This 4-digit code is invalid or has expired. Request a new code."]}, status=400)
    from .models import PasswordResetOTP
    with transaction.atomic():
        otp = PasswordResetOTP.objects.select_for_update().filter(user=user, is_used=False).order_by("-created_at").first()
        valid = otp and otp.expires_at > timezone.now() and otp.attempts < 5 and check_password(token, otp.code_hash)
        if not valid:
            if otp:
                otp.attempts += 1
                if otp.attempts >= 5:
                    otp.is_used = True
                otp.save(update_fields=["attempts", "is_used"])
            return JsonResponse({"token": ["This 4-digit code is invalid or has expired. Request a new code."]}, status=400)
        otp.is_used = True
        otp.save(update_fields=["is_used"])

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
    completed_organization = Organization.objects.filter(
        owner=request.user, onboarding_complete=True
    ).order_by("-created_at").first()
    if completed_organization:
        return redirect("dashboard")
    organization = Organization.objects.filter(owner=request.user).order_by("-created_at").first()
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
    # A customer becomes overdue immediately after the invoice due date.
    # gracePeriodDays controls reminders/credit policy, not dashboard visibility.
    overdue_cutoff = today
    for invoice in _invoice_summaries(organization):
        if invoice.get("dueDate") and invoice["dueDate"] < overdue_cutoff.isoformat() and invoice.get("remainingBalance", 0) > 0:
            customer_totals.setdefault(int(invoice["customerId"]), {"balance": Decimal("0"), "overdue": Decimal("0")})["overdue"] += Decimal(str(invoice["remainingBalance"]))
    credit_sales = sum((e.debit for e in period_entries if e.entry_type == LedgerEntry.SALE), Decimal("0"))
    today_sales = entries.filter(entry_type=LedgerEntry.SALE, posted_at__date=today).aggregate(total=Sum("debit"))["total"] or Decimal("0")
    today_collections = entries.filter(entry_type=LedgerEntry.PAYMENT, posted_at__date=today).aggregate(total=Sum("credit"))["total"] or Decimal("0")
    collected = sum((e.credit for e in period_entries if e.entry_type == LedgerEntry.PAYMENT), Decimal("0"))
    collected -= sum((e.debit for e in period_entries if e.entry_type == LedgerEntry.ADJUSTMENT and isinstance(e.details, dict) and e.details.get("direction") == "DEBIT_INCREASE_DEBT"), Decimal("0"))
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
        elif entry.entry_type == LedgerEntry.ADJUSTMENT and isinstance(entry.details, dict) and entry.details.get("direction") == "DEBIT_INCREASE_DEBT":
            payment_buckets[idx] -= entry.debit
    sales = [float(value) for value in sales_buckets]
    payments = [float(value) for value in payment_buckets]

    expense_access = _has_expense_plan_access(organization)
    subscription = _subscription_for(organization)
    daily_sales_access = subscription.plan_id in {"trial", "basic", "pro"} and subscription.status in {"active", "trialing"}
    raw_daily_month = request.GET.get("daily_month", today.strftime("%Y-%m"))
    try:
        daily_month_start = date.fromisoformat(raw_daily_month + "-01")
    except ValueError:
        return _inventory_error("Choose a valid daily-sales month.")
    if daily_month_start.strftime("%Y-%m") != raw_daily_month or daily_month_start > today.replace(day=1):
        return _inventory_error("Choose a valid past or current daily-sales month.")
    daily_sales_history = None
    if daily_sales_access:
        next_daily_month = (daily_month_start.replace(day=28) + timedelta(days=4)).replace(day=1)
        daily_month_end = min(today, next_daily_month - timedelta(days=1))
        daily_rows = {}
        day = daily_month_start
        while day <= daily_month_end:
            daily_rows[day] = {"date": day.isoformat(), "creditSales": Decimal("0"), "collections": Decimal("0")}
            if expense_access:
                daily_rows[day].update({"expenses": Decimal("0"), "netCashFlow": Decimal("0")})
            day += timedelta(days=1)
        daily_entries = entries.filter(posted_at__date__gte=daily_month_start, posted_at__date__lte=daily_month_end)
        for entry in daily_entries:
            entry_day = timezone.localtime(entry.posted_at).date()
            row = daily_rows.get(entry_day)
            if row is None:
                continue
            if entry.entry_type == LedgerEntry.SALE:
                row["creditSales"] += entry.debit
            elif entry.entry_type == LedgerEntry.PAYMENT:
                row["collections"] += entry.credit
            elif entry.entry_type == LedgerEntry.ADJUSTMENT and isinstance(entry.details, dict) and entry.details.get("direction") == "DEBIT_INCREASE_DEBT":
                row["collections"] -= entry.debit
        if expense_access:
            for expense in Expense.objects.filter(
                organization=organization, is_void=False,
                expense_date__gte=daily_month_start, expense_date__lte=daily_month_end,
            ).values("expense_date").annotate(total=Sum("amount")):
                daily_rows[expense["expense_date"]]["expenses"] = expense["total"] or Decimal("0")
        daily_totals = {"creditSales": Decimal("0"), "collections": Decimal("0")}
        if expense_access:
            daily_totals.update({"expenses": Decimal("0"), "netCashFlow": Decimal("0")})
        serialized_daily_rows = []
        for row in daily_rows.values():
            if expense_access:
                row["netCashFlow"] = row.get("collections", Decimal("0")) - row.get("expenses", Decimal("0"))
            for key in ("creditSales", "collections", "expenses", "netCashFlow"):
                if key in row:
                    daily_totals[key] += row[key]
                    row[key] = float(row[key])
            serialized_daily_rows.append(row)
        daily_sales_history = {
            "month": daily_month_start.strftime("%Y-%m"),
            "label": daily_month_start.strftime("%B %Y"),
            "start": daily_month_start.isoformat(), "end": daily_month_end.isoformat(),
            "rows": serialized_daily_rows,
            "totals": {key: float(value) for key, value in daily_totals.items()},
            "includesExpenses": expense_access,
        }
    monthly_cash_flow = None
    cash_flow_chart = None
    expense_records = []
    raw_cash_flow_month = request.GET.get("month", today.strftime("%Y-%m"))
    try:
        current_month_start = date.fromisoformat(raw_cash_flow_month + "-01")
    except ValueError:
        return _inventory_error("Choose a valid cash-flow month.")
    if current_month_start.strftime("%Y-%m") != raw_cash_flow_month or current_month_start > today.replace(day=1):
        return _inventory_error("Choose a valid past or current cash-flow month.")
    if expense_access:
        next_cash_month = (current_month_start.replace(day=28) + timedelta(days=4)).replace(day=1)
        selected_month_end = min(today, next_cash_month - timedelta(days=1))
        current_month_totals = _monthly_cash_flow(organization, current_month_start, selected_month_end)
        monthly_cash_flow = {
            "month": current_month_start.strftime("%B %Y"),
            "start": current_month_start.isoformat(),
            "end": selected_month_end.isoformat(),
            "collections": float(current_month_totals["collections"]),
            "expenses": float(current_month_totals["expenses"]),
            "net": float(current_month_totals["net"]),
        }
        cash_flow_months, cash_flow_collections, cash_flow_expenses = [], [], []
        month_start = current_month_start
        for _ in range(5):
            month_start = (month_start - timedelta(days=1)).replace(day=1)
        for _ in range(6):
            next_month = (month_start.replace(day=28) + timedelta(days=4)).replace(day=1)
            month_end = min(selected_month_end, next_month - timedelta(days=1))
            values = _monthly_cash_flow(organization, month_start, month_end) if month_start <= selected_month_end else {"collections": Decimal("0"), "expenses": Decimal("0"), "net": Decimal("0")}
            cash_flow_months.append(month_start.strftime("%b %Y"))
            cash_flow_collections.append(float(values["collections"]))
            cash_flow_expenses.append(float(values["expenses"]))
            month_start = next_month
        cash_flow_chart = {
            "months": cash_flow_months,
            "collections": cash_flow_collections,
            "expenses": cash_flow_expenses,
            "net": [incoming - outgoing for incoming, outgoing in zip(cash_flow_collections, cash_flow_expenses)],
        }
        expense_records = [
            _expense_json(row) for row in Expense.objects.filter(
                organization=organization, is_void=False,
                expense_date__gte=current_month_start, expense_date__lte=selected_month_end,
            ).select_related("created_by")[:20]
        ]

    products = list(
        InventoryProduct.objects.filter(organization=organization, is_active=True)
        .prefetch_related("location_stocks__location")
    )
    low = [p for p in products if 0 < p.quantity <= p.low_stock_threshold]
    out = [p for p in products if p.quantity <= 0]
    def product_json(p, status):
        return {"id": p.pk, "name": p.name, "sku": p.sku, "quantity": float(p.quantity), "low_stock_threshold": float(p.low_stock_threshold), "unit": p.unit, "status": status}
    recent = [{"id": e.pk, "reference": e.reference, "customerId": e.customer_id, "customerName": e.customer.business_name, "description": e.description, "debit": float(e.debit), "credit": float(e.credit), "type": e.get_entry_type_display(), "status": e.status, "date": timezone.localtime(e.posted_at).isoformat()} for e in entries.order_by("-posted_at", "-pk")[:10]]
    return JsonResponse({
        "organization": {"id": organization.pk, "name": organization.name, "businessType": organization.business_type_other if organization.business_type == "Others" else organization.business_type, "currency": organization.currency},
        "range": {"key": range_key, "start": start.isoformat(), "end": end.isoformat()},
        "metrics": {"totalReceivables": float(receivables), "totalCollected": float(collected), "totalCreditSales": float(credit_sales), "todaySales": float(today_sales), "todayCollections": float(today_collections), "overdueDebts": float(overdue), "activeCustomersCount": sum(1 for c in customers if not c.is_suspended), "totalCustomersCount": len(customers), "availableCreditExposure": float(available), "totalCreditLimits": float(limits)},
        "chartData": {"months": labels, "creditSales": sales, "collections": payments, "debtDistribution": [float(distribution[k]) for k in ("active", "approaching", "overdue", "exceeded")]},
        "recentTransactions": recent, "attentionCustomers": attention[:10],
        "expenseAccess": expense_access,
        "dailySalesAccess": daily_sales_access,
        "dailySalesHistory": daily_sales_history,
        "canManageExpenses": expense_access and _can(request, "expenses"),
        "cashFlowMonth": current_month_start.strftime("%Y-%m"),
        "monthlyCashFlow": monthly_cash_flow,
        "cashFlowChart": cash_flow_chart,
        "monthlyExpenses": expense_records,
        "today": today.isoformat(),
        "inventory": {
            "summary": {
                "totalGoods": len(products),
                "totalStockQuantity": sum((p.quantity for p in products), Decimal("0")),
                "lowStockCount": len(low),
                "outOfStockCount": len(out),
            },
            "alerts": [product_json(p, "out_of_stock") for p in out[:3]] + [product_json(p, "low_stock") for p in low[:3]],
            "products": [_inventory_product_json(product) for product in products],
        },
    })


ROLE_PERMISSIONS = {
    StaffMember.OWNER: {"credit_sales", "payments", "customers", "credit_limits", "adjustments", "suspensions", "staff", "inventory", "reports", "settings", "subscription", "billing", "expenses"},
    StaffMember.MANAGER: {"credit_sales", "payments", "customers", "credit_limits", "suspensions", "inventory", "reports", "expenses"},
    StaffMember.CASHIER: {"credit_sales", "payments", "customers", "reports"},
}


def _inventory_org(request):
    """Resolve only an organization the signed-in owner or staff member can access."""
    requested_id = request.headers.get("X-Organization-ID", "").strip()
    if requested_id:
        try:
            organization_id = int(requested_id)
        except (TypeError, ValueError):
            return None
        owner_org = Organization.objects.filter(
            pk=organization_id, owner=request.user, onboarding_complete=True, is_active=True
        ).first()
        if owner_org:
            return owner_org
        membership = StaffMember.objects.select_related("organization").filter(
            organization_id=organization_id, user=request.user, is_active=True,
            organization__onboarding_complete=True, organization__is_active=True,
        ).first()
        return membership.organization if membership else None

    owner_org = Organization.objects.filter(owner=request.user, onboarding_complete=True, is_active=True).order_by("-created_at").first()
    if owner_org:
        return owner_org
    membership = StaffMember.objects.select_related("organization").filter(
        user=request.user, is_active=True, organization__onboarding_complete=True, organization__is_active=True
    ).first()
    return membership.organization if membership else None


def _can(request, permission):
    if Organization.objects.filter(owner=request.user, onboarding_complete=True).exists():
        return True
    membership = StaffMember.objects.filter(user=request.user, is_active=True).first()
    return bool(membership and permission in ROLE_PERMISSIONS.get(membership.role, set()))


def _permission_denied(request, permission):
    return None if _can(request, permission) else _inventory_error("Your staff role does not allow this action.", 403)


def _has_expense_plan_access(organization):
    subscription = _subscription_for(organization)
    return subscription.plan_id == "pro" and subscription.status == "active"


def _expense_access_error(request, organization):
    if not _has_expense_plan_access(organization):
        return JsonResponse({
            "detail": "Business expense tracking and cash-flow reporting are available on the active Pro plan.",
            "code": "pro_required",
        }, status=403)
    return None


def _expense_write_permission_error(request):
    return _permission_denied(request, "expenses")


def _expense_json(expense):
    return {
        "id": expense.pk,
        "amount": float(expense.amount),
        "category": expense.category,
        "categoryLabel": expense.get_category_display(),
        "date": expense.expense_date.isoformat(),
        "note": expense.note,
        "createdBy": expense.created_by.get_full_name() if expense.created_by else "",
        "createdAt": expense.created_at.isoformat(),
    }


def _monthly_cash_flow(organization, month_start, month_end):
    collections = LedgerEntry.objects.filter(
        organization=organization,
        status="Posted",
        entry_type=LedgerEntry.PAYMENT,
        posted_at__date__gte=month_start,
        posted_at__date__lte=month_end,
    ).aggregate(total=Sum("credit"))["total"] or Decimal("0")
    expenses = Expense.objects.filter(
        organization=organization,
        is_void=False,
        expense_date__gte=month_start,
        expense_date__lte=month_end,
    ).aggregate(total=Sum("amount"))["total"] or Decimal("0")
    return {"collections": collections, "expenses": expenses, "net": collections - expenses}


def _inventory_status(product):
    if product.quantity <= 0:
        return "out_of_stock"
    if product.quantity <= product.low_stock_threshold:
        return "low_stock"
    return "in_stock"


def _inventory_product_json(product):
    location_breakdown = [
        {"location_id": row.location_id, "location": row.location.name, "quantity": float(row.quantity)}
        for row in product.location_stocks.select_related("location").filter(location__is_active=True).order_by("location__name")
    ]
    return {
        "id": product.pk, "organization_id": product.organization_id, "name": product.name,
        "sku": product.sku, "category": product.category, "supplier": product.supplier,
        "description": product.description, "selling_price": float(product.selling_price),
        "cost_price": float(product.cost_price), "quantity": float(product.quantity),
        "unit": product.unit, "low_stock_threshold": float(product.low_stock_threshold),
        "status": _inventory_status(product), "is_archived": not product.is_active,
        "locations": location_breakdown,
        "date_added": product.created_at.date().isoformat(), "last_updated": product.updated_at.isoformat(),
    }


def _inventory_error(detail, status=400):
    return JsonResponse({"detail": detail}, status=status)


@login_required
@require_http_methods(["GET", "POST"])
def expenses_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before managing expenses.", 409)
    denied = _expense_access_error(request, organization)
    if denied:
        return denied

    today = timezone.localdate()
    if request.method == "GET":
        raw_month = request.GET.get("month", today.strftime("%Y-%m"))
        try:
            month_start = date.fromisoformat(raw_month + "-01")
        except ValueError:
            return _inventory_error("Choose a valid expense month.")
        if month_start.strftime("%Y-%m") != raw_month:
            return _inventory_error("Choose a valid expense month.")
        next_month = (month_start.replace(day=28) + timedelta(days=4)).replace(day=1)
        month_end = next_month - timedelta(days=1)
        totals = _monthly_cash_flow(organization, month_start, month_end)
        records = Expense.objects.filter(
            organization=organization,
            is_void=False,
            expense_date__gte=month_start,
            expense_date__lte=month_end,
        ).select_related("created_by")[:500]
        return JsonResponse({
            "month": raw_month,
            "summary": {key: float(value) for key, value in totals.items()},
            "expenses": [_expense_json(row) for row in records],
            "categories": [{"value": value, "label": label} for value, label in Expense.CATEGORY_CHOICES],
        })

    denied = _expense_write_permission_error(request)
    if denied:
        return denied

    payload, error = _read_json_payload(request)
    if error:
        return error
    try:
        amount = Decimal(str(payload.get("amount", "")))
    except Exception:
        return _inventory_error("Enter a valid expense amount.")
    if not _fits_decimal(amount, 14, 2) or amount <= 0:
        return _inventory_error("Expense amount must be greater than zero and no more than 12 digits before decimals.")
    category = str(payload.get("category", "")).strip()
    allowed_categories = {value for value, _ in Expense.CATEGORY_CHOICES}
    if category not in allowed_categories:
        return _inventory_error("Choose one of the listed wholesale expense categories.")
    try:
        expense_date = date.fromisoformat(str(payload.get("date", "")))
    except (TypeError, ValueError):
        return _inventory_error("Enter a valid expense date.")
    if expense_date > today:
        return _inventory_error("Expense date cannot be in the future.")
    audit_reason = str(payload.get("auditReason", "")).strip()
    if _has_pro_entitlements(organization) and expense_date < today:
        if request.user.pk != organization.owner_id:
            return _inventory_error("Pro backdate lock: staff can only record expenses dated today.", 403)
        if len(audit_reason) < 6:
            return _inventory_error("Enter a reason of at least 6 characters to backdate this expense.")
    note = str(payload.get("note", "")).strip()
    if len(note) > 300:
        return _inventory_error("Expense note must be 300 characters or fewer.")
    expense = Expense.objects.create(
        organization=organization,
        amount=amount,
        category=category,
        expense_date=expense_date,
        note=note,
        created_by=request.user,
    )
    _audit_event(request, organization, "expense_created", "Expense", expense.pk, str(expense.pk),
                 after={"amount": float(amount), "category": category, "date": expense_date.isoformat(), "note": note}, reason=audit_reason)
    return JsonResponse({"expense": _expense_json(expense)}, status=201)


@login_required
@require_http_methods(["POST"])
def expense_void_api(request, expense_id):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding before managing expenses.", 409)
    denied = _expense_access_error(request, organization)
    if denied:
        return denied
    denied = _expense_write_permission_error(request)
    if denied:
        return denied
    try:
        payload = json.loads(request.body or b"{}")
    except (json.JSONDecodeError, UnicodeDecodeError):
        return _inventory_error("The request body must contain valid JSON.")
    if not isinstance(payload, dict) or payload.get("confirm") is not True:
        return _inventory_error("Confirm that this expense should be voided.")
    audit_reason = str(payload.get("reason", "")).strip()
    if _has_pro_entitlements(organization) and len(audit_reason) < 6:
        return _inventory_error("Enter a reason of at least 6 characters to void this Pro expense.")
    expense = Expense.objects.filter(organization=organization, pk=expense_id, is_void=False).first()
    if expense is None:
        return _inventory_error("Expense not found or already voided.", 404)
    before = {"amount": float(expense.amount), "category": expense.category, "date": expense.expense_date.isoformat(), "note": expense.note, "is_void": False}
    expense.is_void = True
    expense.voided_at = timezone.now()
    expense.voided_by = request.user
    expense.save(update_fields=["is_void", "voided_at", "voided_by", "updated_at"])
    _audit_event(request, organization, "expense_voided", "Expense", expense.pk, str(expense.pk), before=before, after={"is_void": True}, reason=audit_reason)
    return JsonResponse({"id": expense.pk, "voided": True})


def _supplier_invoice_json(invoice):
    paid = invoice.payments.aggregate(total=Sum("amount"))["total"] or Decimal("0")
    remaining = max(Decimal("0"), invoice.amount - paid)
    return {
        "id": invoice.pk, "supplier_name": invoice.supplier_name, "supplier_phone": invoice.supplier_phone,
        "supplier_email": invoice.supplier_email, "invoice_number": invoice.invoice_number,
        "issue_date": invoice.issue_date.isoformat(), "due_date": invoice.due_date.isoformat() if invoice.due_date else "",
        "amount": float(invoice.amount), "paid": float(paid), "balance": float(remaining),
        "notes": invoice.notes, "status": "Paid" if remaining == 0 else "Partially Paid" if paid else "Unpaid",
        "payments": [{"id": row.pk, "amount": float(row.amount), "date": row.payment_date.isoformat(),
                      "method": row.method, "reference": row.reference} for row in invoice.payments.all()],
    }


@login_required
@require_http_methods(["GET", "POST"])
def supplier_invoices_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding first.", 409)
    denied = _pro_denied(organization)
    if denied:
        return denied
    if request.method == "GET":
        if not _can(request, "reports"):
            return _inventory_error("Your role cannot view supplier balances.", 403)
        invoices = SupplierInvoice.objects.filter(organization=organization).prefetch_related("payments")[:1000]
        rows = [_supplier_invoice_json(item) for item in invoices]
        return JsonResponse({"invoices": rows, "outstanding": sum((Decimal(str(row["balance"])) for row in rows), Decimal("0"))})
    if not _can(request, "expenses"):
        return _inventory_error("Your role cannot manage supplier accounts payable.", 403)
    payload, error = _read_json_payload(request)
    if error:
        return error
    supplier = str(payload.get("supplier_name", "")).strip()
    invoice_number = str(payload.get("invoice_number", "")).strip()
    phone = str(payload.get("supplier_phone", "")).strip()
    email = str(payload.get("supplier_email", "")).strip().lower()
    notes = str(payload.get("notes", "")).strip()
    try:
        amount = Decimal(str(payload.get("amount", "")))
        issue_date = date.fromisoformat(str(payload.get("issue_date", "")))
        due_date = date.fromisoformat(str(payload.get("due_date", ""))) if payload.get("due_date") else None
    except Exception:
        return _inventory_error("Enter valid supplier invoice dates and amount.")
    if not supplier or len(supplier) > 200 or not invoice_number or len(invoice_number) > 80 or len(phone) > 32 or len(notes) > 500:
        return _inventory_error("Supplier name, invoice number, phone, or notes are invalid.")
    if not _fits_decimal(amount, 14, 2) or amount <= 0 or issue_date > timezone.localdate() or (due_date and due_date < issue_date):
        return _inventory_error("Invoice amount must be positive; issue date cannot be future and due date cannot precede it.")
    audit_reason = str(payload.get("auditReason", "")).strip()
    if issue_date < timezone.localdate():
        if request.user.pk != organization.owner_id:
            return _inventory_error("Pro backdate lock: staff can only enter supplier invoices dated today.", 403)
        if len(audit_reason) < 6:
            return _inventory_error("Enter a reason of at least 6 characters to backdate this supplier invoice.")
    if email:
        try:
            validate_email(email)
        except ValidationError:
            return _inventory_error("Enter a valid supplier email address.")
    if SupplierInvoice.objects.filter(organization=organization, invoice_number=invoice_number).exists():
        return _inventory_error("That supplier invoice number is already recorded.", 409)
    invoice = SupplierInvoice.objects.create(
        organization=organization, supplier_name=supplier, supplier_phone=phone, supplier_email=email,
        invoice_number=invoice_number, issue_date=issue_date, due_date=due_date, amount=amount, notes=notes,
        created_by=request.user,
    )
    after = _supplier_invoice_json(invoice)
    _audit_event(request, organization, "supplier_invoice_created", "SupplierInvoice", invoice.pk, invoice_number, after=after, reason=audit_reason)
    return JsonResponse(after, status=201)


@login_required
@require_http_methods(["POST"])
def supplier_invoice_payment_api(request, invoice_id):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding first.", 409)
    denied = _pro_denied(organization)
    if denied:
        return denied
    if not _can(request, "expenses"):
        return _inventory_error("Your role cannot manage supplier accounts payable.", 403)
    payload, error = _read_json_payload(request)
    if error:
        return error
    try:
        amount = Decimal(str(payload.get("amount", "")))
        payment_date = date.fromisoformat(str(payload.get("date", "")))
    except Exception:
        return _inventory_error("Enter a valid supplier payment amount and date.")
    method = str(payload.get("method", "Bank Transfer")).strip()
    reference = str(payload.get("reference", "")).strip()
    if not _fits_decimal(amount, 14, 2) or amount <= 0 or payment_date > timezone.localdate() or method not in {"Bank Transfer", "POS", "Cash", "Other"} or len(reference) > 80:
        return _inventory_error("Supplier payment amount, date, method, or reference is invalid.")
    audit_reason = str(payload.get("auditReason", "")).strip()
    if payment_date < timezone.localdate():
        if request.user.pk != organization.owner_id:
            return _inventory_error("Pro backdate lock: staff can only record supplier payments dated today.", 403)
        if len(audit_reason) < 6:
            return _inventory_error("Enter a reason of at least 6 characters to backdate this supplier payment.")
    with transaction.atomic():
        invoice = SupplierInvoice.objects.select_for_update().filter(organization=organization, pk=invoice_id).first()
        if invoice is None:
            return _inventory_error("Supplier invoice not found.", 404)
        paid = invoice.payments.aggregate(total=Sum("amount"))["total"] or Decimal("0")
        balance = invoice.amount - paid
        if amount > balance:
            return _inventory_error("Supplier payment cannot exceed the invoice balance.", 409)
        payment = SupplierPayment.objects.create(
            organization=organization, invoice=invoice, amount=amount, payment_date=payment_date,
            method=method, reference=reference, created_by=request.user,
        )
        _audit_event(request, organization, "supplier_payment_created", "SupplierPayment", payment.pk, invoice.invoice_number,
                     before={"balance": float(balance)}, after={"amount": float(amount), "balance": float(balance - amount), "date": payment_date.isoformat()}, reason=audit_reason)
    return JsonResponse(_supplier_invoice_json(invoice))


@login_required
@require_http_methods(["GET"])
def pro_analytics_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding first.", 409)
    denied = _pro_denied(organization)
    if denied:
        return denied
    today = timezone.localdate()
    raw_month = request.GET.get("month", today.strftime("%Y-%m"))
    try:
        month_start = date.fromisoformat(raw_month + "-01")
    except ValueError:
        return _inventory_error("Choose a valid reporting month.")
    if month_start.strftime("%Y-%m") != raw_month or month_start > today.replace(day=1):
        return _inventory_error("Choose a valid past or current reporting month.")
    month_end = min(today, (month_start.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1))
    invoices = _invoice_summaries(organization)
    aging = {"0_30": {"label": "0–30 days overdue", "amount": Decimal("0"), "customers": {}},
             "31_60": {"label": "31–60 days overdue", "amount": Decimal("0"), "customers": {}},
             "61_90": {"label": "61–90 days overdue", "amount": Decimal("0"), "customers": {}},
             "90_plus": {"label": "90+ days overdue", "amount": Decimal("0"), "customers": {}}}
    for invoice in invoices:
        remaining = Decimal(str(invoice["remainingBalance"]))
        if remaining <= 0 or not invoice.get("dueDate"):
            continue
        invoice_due_date = date.fromisoformat(invoice["dueDate"])
        if invoice_due_date > today:
            continue
        days_overdue = max(0, (today - invoice_due_date).days)
        bucket_key = "0_30" if days_overdue <= 30 else "31_60" if days_overdue <= 60 else "61_90" if days_overdue <= 90 else "90_plus"
        bucket = aging[bucket_key]
        bucket["amount"] += remaining
        customer_key = str(invoice["customerId"])
        customer = bucket["customers"].setdefault(customer_key, {"customer_id": customer_key, "name": invoice["customerName"], "balance": Decimal("0"), "invoices": []})
        customer["balance"] += remaining
        customer["invoices"].append({"invoice_id": str(invoice["id"]), "due_date": invoice["dueDate"], "days_overdue": days_overdue, "balance": float(remaining)})
    aging_json = {key: {"label": row["label"], "amount": float(row["amount"]), "customer_count": len(row["customers"]),
                        "customers": [{**item, "balance": float(item["balance"])} for item in row["customers"].values()]}
                  for key, row in aging.items()}

    sales_entries = LedgerEntry.objects.filter(organization=organization, entry_type=LedgerEntry.SALE, status="Posted", posted_at__date__gte=month_start, posted_at__date__lte=month_end)
    sales_total = sales_entries.aggregate(total=Sum("debit"))["total"] or Decimal("0")
    cogs = Decimal("0")
    known_line_count = 0
    total_line_count = 0
    product_margin = defaultdict(lambda: {"name": "", "sales": Decimal("0"), "cogs": Decimal("0"), "quantity": Decimal("0"), "cost_known": True})
    for entry in sales_entries:
        invoice_data = entry.details.get("invoice", {})
        for item in invoice_data.get("items", []):
            total_line_count += 1
            if item.get("costKnown"):
                cost = Decimal(str(item.get("costTotal", 0)))
                known_line_count += 1
                cogs += cost
            else:
                cost = Decimal("0")
            product_id = str(item.get("productId") or "unmatched:" + str(item.get("description", "")))
            row = product_margin[product_id]
            row["name"] = item.get("description", "Unmatched sale item")
            row["sales"] += Decimal(str(item.get("total", 0)))
            row["cogs"] += cost
            row["quantity"] += Decimal(str(item.get("qty", 0)))
            row["cost_known"] = row["cost_known"] and bool(item.get("costKnown"))
    expenses_total = Expense.objects.filter(organization=organization, is_void=False, expense_date__gte=month_start, expense_date__lte=month_end).aggregate(total=Sum("amount"))["total"] or Decimal("0")
    cost_coverage = round(known_line_count * 100 / total_line_count, 1) if total_line_count else (100 if sales_total == 0 else 0)
    cogs_complete = cost_coverage == 100
    product_rows = [{"product_id": key if key.isdigit() else None, "name": row["name"], "sales": float(row["sales"]),
                     "cogs": float(row["cogs"]) if row["cost_known"] else None,
                     "gross_profit": float(row["sales"] - row["cogs"]) if row["cost_known"] else None,
                     "cost_known": row["cost_known"], "quantity": float(row["quantity"])}
                    for key, row in product_margin.items()]
    product_rows.sort(key=lambda item: item["gross_profit"], reverse=True)
    return JsonResponse({
        "month": raw_month,
        "aging": aging_json,
        "profitability": {"sales": float(sales_total), "cogs": float(cogs), "expenses": float(expenses_total),
                          "gross_profit": float(sales_total - cogs) if cogs_complete else None,
                          "net_profit": float(sales_total - cogs - expenses_total) if cogs_complete else None,
                          "cost_coverage_percent": cost_coverage, "cogs_complete": cogs_complete,
                          "known_lines": known_line_count, "total_lines": total_line_count, "products": product_rows},
    })


@login_required
@require_http_methods(["GET"])
def pro_audit_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding first.", 409)
    denied = _pro_denied(organization)
    if denied:
        return denied
    if request.user.pk != organization.owner_id:
        return _inventory_error("Only the business owner can view the Pro anti-fraud audit trail.", 403)
    rows = AuditEvent.objects.filter(organization=organization).select_related("actor")[:500]
    return JsonResponse([{"id": row.pk, "action": row.action, "object_type": row.object_type, "object_id": row.object_id,
                          "reference": row.reference, "reason": row.reason, "before": row.before, "after": row.after,
                          "actor": row.actor.get_full_name() or row.actor.email if row.actor else "Former user",
                          "created_at": timezone.localtime(row.created_at).isoformat()} for row in rows], safe=False)


@login_required
@require_http_methods(["GET", "POST", "PATCH"])
def manual_customer_reminder_api(request, customer_id):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding first.", 409)
    customer = Customer.objects.filter(pk=customer_id, organization=organization, is_active=True).first()
    if not customer:
        return _inventory_error("Customer not found.", 404)
    invoices = [row for row in _invoice_summaries(organization, customer.pk) if Decimal(str(row["remainingBalance"])) > 0]
    owed = _customer_balance(customer)["balance"]
    if owed <= 0:
        return _inventory_error("This customer has no outstanding balance.", 400)
    if customer.email and _send_customer_invoice_reminder(organization, customer, invoices):
        log = PaymentReminderLog.objects.create(organization=organization, customer=customer, channel="email", amount_owed=owed, status="sent", sent_at=timezone.now())
        return JsonResponse({"status": "sent", "message": "Reminder sent by email.", "logId": log.pk})
    message = f"{organization.name}: {customer.full_name} owes {organization.currency} {owed:,.2f}. Please contact the shop to arrange payment."
    log = PaymentReminderLog.objects.create(organization=organization, customer=customer, channel="in_app", amount_owed=owed, status="recorded", sent_at=timezone.now())
    OrganizationNotification.objects.create(organization=organization, reference_key=f"reminder:{log.pk}", type="warning", category="Payment Reminder", title="Owing customer reminder", message=message, customer=customer)
    return JsonResponse({"status": "recorded", "message": message, "logId": log.pk})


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
        if payload.get("action") == "reset_password":
            temporary_password = secrets.token_urlsafe(9)
            member.user.set_password(temporary_password)
            member.user.save(update_fields=["password"])
            member.must_change_password = True
            member.save(update_fields=["must_change_password", "updated_at"])
            _audit_event(request, organization, "staff_password_reset", "StaffMember", member.pk, member.user.email)
            return JsonResponse({"id": str(member.pk), "temporary_password": temporary_password, "must_change_password": True})
        old_active = member.is_active
        if payload.get("is_active") is True and not member.is_active:
            subscription = _subscription_for(organization)
            active_staff_count = StaffMember.objects.filter(organization=organization, is_active=True).count()
            if subscription.status != "active" or subscription.plan_id == "trial":
                return _inventory_error("Staff accounts require an active paid plan. Upgrade to Basic to add staff.", 403)
            if subscription.plan_id == "basic" and active_staff_count >= 3:
                return _inventory_error("Basic includes up to 3 active staff accounts. Deactivate a staff account or upgrade your plan.", 409)
        member.is_active = payload.get("is_active") is True
        member.user.is_active = member.is_active
        member.user.save(update_fields=["is_active"])
        member.save(update_fields=["is_active", "updated_at"])
        _audit_event(request, organization, "staff_status_changed", "StaffMember", member.pk, member.user.email,
                     before={"is_active": old_active}, after={"is_active": member.is_active})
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
    before_member = ({"name": member.user.get_full_name(), "email": member.user.email, "phone": member.phone,
                      "role": member.role, "branch": member.branch, "is_active": member.is_active} if member else None)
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
        if not member:
            Organization.objects.select_for_update().get(pk=organization.pk)
            subscription = _subscription_for(organization)
            active_staff_count = StaffMember.objects.filter(organization=organization, is_active=True).count()
            if subscription.status != "active" or subscription.plan_id == "trial":
                return _inventory_error("Staff accounts require an active paid plan. Upgrade to Basic to add staff.", 403)
            if subscription.plan_id == "basic" and active_staff_count >= 3:
                return _inventory_error("Basic includes up to 3 active staff accounts. Deactivate a staff account or upgrade your plan.", 409)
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
    _audit_event(request, organization, "staff_updated" if before_member else "staff_created", "StaffMember", member.pk, email,
                 before=before_member, after={"name": name, "email": email, "phone": phone, "role": role, "branch": branch, "is_active": True})
    if password:
        result["temporary_password"] = password
    return JsonResponse(result, status=201 if not member_id else 200)


DEFAULT_ORG_SETTINGS = {
    "defaultCreditTerms": 14, "defaultCreditLimit": 2500000,
    "warningThresholdPercent": 80, "blockOnExceedLimit": True,
    "gracePeriodDays": 3, "invoicePrefix": "INV", "receiptPrefix": "RCP",
    "paymentMethods": ["Bank Transfer", "POS", "Cash", "Other"],
    "invoiceFooterNote": "", "sessionTimeoutMinutes": 30,
    "bankName": "", "bankAccountName": "", "bankAccountNumber": "",
    "requireReversalReason": True, "twoFactorAdmin": True,
    "emailNotifications": True, "smsPaymentAlerts": True,
    "whatsappPaymentAlerts": True,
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
        "creditOverridePinConfigured": bool(organization.credit_override_pin_hash),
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
    before_profile = {"businessName": organization.name, "businessType": organization.business_type,
                      "address": organization.address, "phone": organization.phone, "email": organization.email,
                      "currency": organization.currency, "taxId": organization.tax_id,
                      "appSettings": {key: value for key, value in (organization.app_settings or {}).items() if key != "bankAccountNumber"}}

    current_subscription = _subscription_for(organization)
    paid_basic_access = current_subscription.plan_id in {"basic", "pro"} and current_subscription.status == "active"
    pin_update = payload.get("creditOverridePin")
    if pin_update is not None:
        if current_subscription.plan_id != "pro" or current_subscription.status != "active":
            return _inventory_error("Owner PIN credit overrides are a Pro-only feature.", 403)
        if request.user.pk != organization.owner_id:
            return _inventory_error("Only the business owner can configure the credit override PIN.", 403)
        if not isinstance(pin_update, str) or (pin_update and not re.fullmatch(r"\d{4,8}", pin_update)):
            return _inventory_error("Use a 4–8 digit owner override PIN, or leave it empty to remove the PIN.")
        organization.credit_override_pin_hash = make_password(pin_update) if pin_update else ""
        organization.credit_override_pin_failed_attempts = 0
        organization.credit_override_pin_locked_until = None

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
    if not paid_basic_access and logo_data != organization.logo_data:
        return _inventory_error("Branded documents and logo uploads are available on paid plans.", 403)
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
    if not (current_subscription.plan_id == "pro" and current_subscription.status == "active") and merged.get("whatsappPaymentAlerts") != current.get("whatsappPaymentAlerts", True):
        return _inventory_error("Automated WhatsApp debt reminders are available on the active Pro plan only.", 403)
    for field, maximum in (("bankName", 120), ("bankAccountName", 160), ("bankAccountNumber", 34)):
        merged[field] = str(merged.get(field, "")).strip()
        if len(merged[field]) > maximum:
            return _inventory_error(f"{field.replace('bank', 'Bank ').replace('Name', ' name').replace('Number', ' number').strip()} is too long.")
    if merged["bankAccountNumber"] and not re.fullmatch(r"[0-9\s-]{6,34}", merged["bankAccountNumber"]):
        return _inventory_error("Enter a valid bank account number using digits only.")
    if not paid_basic_access and any(
        merged[key] != current.get(key, "") for key in ("bankName", "bankAccountName", "bankAccountNumber")
    ):
        return _inventory_error("Bank details on customer documents are available on paid plans.", 403)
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
    boolean_settings = {"blockOnExceedLimit", "requireReversalReason", "twoFactorAdmin", "emailNotifications", "smsPaymentAlerts", "whatsappPaymentAlerts", "creditThresholdAlerts", "dailySummaryDigest"}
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
    update_fields = ["name", "business_type", "business_type_other", "address", "phone", "email", "currency", "tax_id", "logo_data", "default_credit_terms", "app_settings"]
    if pin_update is not None:
        update_fields.extend(["credit_override_pin_hash", "credit_override_pin_failed_attempts", "credit_override_pin_locked_until"])
    organization.save(update_fields=update_fields + ["updated_at"])
    _audit_event(request, organization, "organization_settings_updated", "Organization", organization.pk, organization.name,
                 before=before_profile,
                 after={"businessName": organization.name, "businessType": organization.business_type,
                        "address": organization.address, "phone": organization.phone, "email": organization.email,
                        "currency": organization.currency, "taxId": organization.tax_id,
                        "appSettings": {key: value for key, value in merged.items() if key != "bankAccountNumber"}})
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


def _has_basic_entitlements(organization):
    subscription = _subscription_for(organization)
    return subscription.plan_id in {"basic", "pro"} and subscription.status == "active"


def _has_pro_entitlements(organization):
    subscription = _subscription_for(organization)
    return subscription.plan_id == "pro" and subscription.status == "active"


def _pro_denied(organization):
    return None if _has_pro_entitlements(organization) else _inventory_error("This capability is available on the active Pro plan only. Upgrade to Pro to continue.", 403)


def _audit_json_safe(value):
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, dict):
        return {str(key): _audit_json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_audit_json_safe(item) for item in value]
    return value


def _audit_event(request, organization, action, object_type, object_id, reference="", before=None, after=None, reason=""):
    if not _has_pro_entitlements(organization):
        return
    AuditEvent.objects.create(
        organization=organization, actor=request.user if request.user.is_authenticated else None,
        action=action, object_type=object_type, object_id=str(object_id), reference=str(reference)[:100],
        before=_audit_json_safe(before), after=_audit_json_safe(after), reason=str(reason)[:500],
    )


SUBSCRIPTION_PLANS = [
    {
        "id": "trial", "name": "Free Trial", "price": 0, "currency": "NGN",
        "customer_limit": 25, "unlimited": False, "billing_interval": "30_days",
        "duration_days": 30, "badge": "30 days · no payment required", "recommended": False,
        "tagline": "Evaluate the complete bookkeeping workflow for 30 days, with no payment details required.",
        "features": [
            "Daily sales and collections summary",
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
            "Daily sales and collections summary",
            "WhatsApp statements and one-click overdue reminders",
            "Branded receipts and invoices with shop and bank details",
            "Up to 3 staff accounts with role permissions",
            "In-app low-stock and out-of-stock alerts",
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
            "Daily sales and collections summary",
            "Monthly expense tracking and cash-flow reporting",
            "Scheduled SMS, email, and WhatsApp reminders before and after invoice due dates",
            "Owner PIN override for credit-limit and overdue-sale blocks",
            "Immutable staff audit trail and backdate protection",
            "Debtor aging by 30, 60, and 90+ days overdue",
            "Supplier invoices and partial accounts-payable payments",
            "Product margin and net profit reporting",
            "Multiple inventory locations and logged stock transfers",
            "WhatsApp statements and one-click overdue reminders",
            "Branded receipts and invoices with shop and bank details",
            "Staff accounts with role permissions",
            "In-app low-stock and out-of-stock alerts",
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
        "is_pro_features_enabled": subscription.plan_id == "pro" and subscription.status == "active",
    }


def _billing_json(record):
    return {"id": str(record.pk), "reference": record.reference, "invoiceNo": record.invoice_no,
            "plan_id": record.plan_id, "plan_name": record.plan_name, "amount": float(record.amount),
            "currency": record.currency, "date": record.date.isoformat(), "method": record.method,
            "status": record.status, "period": record.period, "action_type": record.action_type}


def _paystack_request(path, method="GET", payload=None):
    secret_key = str(settings.PAYSTACK_SECRET_KEY or "").strip()
    if not secret_key:
        raise RuntimeError("Paystack is not configured. Add PAYSTACK_SECRET_KEY to the environment.")
    key_mode = (
        "live" if secret_key.startswith("sk_live_")
        else "test" if secret_key.startswith("sk_test_")
        else "unknown"
    )
    logger.info("Paystack request endpoint=%s key_mode=%s", path, key_mode)
    safe_payload = dict(payload or {})
    body = json.dumps(payload).encode() if payload is not None else None
    request = urllib.request.Request(
        "https://api.paystack.co" + path, data=body, method=method,
        headers={"Authorization": f"Bearer {secret_key}", "Content-Type": "application/json", "Accept": "application/json", "User-Agent": "RamzyBalance/1.0"},
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            result = json.loads(response.read().decode())
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:500]
        logger.error("Paystack API returned HTTP %s for %s payload=%s: %s", exc.code, path, safe_payload, detail)
        try:
            provider_message = str(json.loads(detail).get("message", "")).strip()
        except (TypeError, ValueError):
            provider_message = ""
        if exc.code in {401, 403}:
            raise PaystackRequestError("Paystack rejected the configured secret key. Check that the Railway key is correct and matches the test/live environment.", exc.code, provider_message) from exc
        raise PaystackRequestError("Paystack rejected the checkout request. Check the plan, amount, currency, and enabled payment channels.", exc.code, provider_message) from exc
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        logger.exception("Paystack API request failed for %s", path)
        raise PaystackRequestError("Could not reach Paystack. Try again shortly.") from exc
    if not result.get("status"):
        raise RuntimeError("Paystack could not complete this request.")
    return result.get("data", {})


def _paystack_plan_code(plan_id):
    return str({"basic": settings.PAYSTACK_BASIC_PLAN_CODE, "pro": settings.PAYSTACK_PRO_PLAN_CODE}.get(plan_id, "") or "").strip()


def _verify_and_activate_paystack_record(organization, reference):
    with transaction.atomic():
        record = SubscriptionBillingRecord.objects.select_for_update().filter(organization=organization, reference=reference).first()
        if record is None:
            raise ValueError("Billing reference was not found.")
        if record.status == "Successful":
            return record, _subscription_for(organization)
        if record.status != "Pending":
            raise ValueError("This billing request is no longer pending.")
        transaction_data = _paystack_request(f"/transaction/verify/{reference}")
        metadata = transaction_data.get("metadata") or {}
        expected_amount = int(Decimal(str(record.amount)) * 100)
        if (transaction_data.get("status") != "success" or transaction_data.get("currency") != "NGN"
                or int(transaction_data.get("amount", 0)) != expected_amount
                or str(metadata.get("organization_id")) != str(organization.pk)
                or str(metadata.get("billing_record_id")) != str(record.pk)):
            raise ValueError("Paystack has not confirmed the correct amount and plan for this business.")
        from .owner_control import approve_payment_record
        approved_org, subscription, _ = approve_payment_record(record.pk, None)
        authorization = transaction_data.get("authorization") or {}
        customer = transaction_data.get("customer") or {}
        subscription.paystack_customer_code = customer.get("customer_code", "")[:64]
        subscription.payment_method = f"Paystack {authorization.get('card_type', 'card')} •••• {authorization.get('last4', '')}"[:160]
        subscription.auto_renew = bool(authorization.get("reusable"))
        subscription.save(update_fields=("paystack_customer_code", "payment_method", "auto_renew", "updated_at"))
        return record, subscription


def _process_paystack_webhook(event):
    data = event.get("data") or {}
    if event.get("event") == "subscription.create":
        customer = data.get("customer") or {}
        plan_code = (data.get("plan") or {}).get("plan_code", "")
        plan_id = next((key for key in ("basic", "pro") if _paystack_plan_code(key) == plan_code and plan_code), None)
        # A Paystack customer email alone is not a safe tenant key: an address
        # may be shared by more than one owner account. Only attach the
        # subscription automatically when the email resolves to one business.
        organizations = Organization.objects.filter(
            owner__email__iexact=customer.get("email", "")
        ).order_by("pk")[:2]
        organization = organizations[0] if len(organizations) == 1 else None
        if organization and plan_id:
            subscription = OrganizationSubscription.objects.filter(organization=organization).first()
            if subscription:
                subscription.paystack_customer_code = str(customer.get("customer_code", ""))[:64]
                subscription.paystack_subscription_code = str(data.get("subscription_code", ""))[:64]
                subscription.paystack_email_token = str(data.get("email_token", ""))[:128]
                subscription.auto_renew = bool(subscription.paystack_subscription_code and subscription.paystack_email_token)
                subscription.save(update_fields=("paystack_customer_code", "paystack_subscription_code", "paystack_email_token", "auto_renew", "updated_at"))
        return
    if event.get("event") == "charge.success":
        reference = str(data.get("reference", ""))
        if not reference:
            return
        record = SubscriptionBillingRecord.objects.filter(reference=reference).select_related("organization").first()
        if record:
            _verify_and_activate_paystack_record(record.organization, reference)
            return
        verified = _paystack_request(f"/transaction/verify/{reference}")
        subscription_code = ((verified.get("subscription") or {}).get("subscription_code")
                             or (data.get("subscription") or {}).get("subscription_code"))
        subscription = OrganizationSubscription.objects.filter(paystack_subscription_code=subscription_code).select_related("organization").first()
        if not subscription or verified.get("status") != "success":
            return
        amount = Decimal(int(verified.get("amount", 0))) / 100
        if amount != subscription.price or verified.get("currency") != "NGN":
            logger.error("Paystack renewal amount mismatch for reference %s", reference)
            return
        with transaction.atomic():
            locked = OrganizationSubscription.objects.select_for_update().get(pk=subscription.pk)
            record, created = SubscriptionBillingRecord.objects.get_or_create(
                organization=locked.organization, reference=reference,
                defaults={"invoice_no": f"RB-{reference[-12:]}", "plan_id": locked.plan_id,
                          "plan_name": locked.plan_name, "amount": amount, "currency": "NGN",
                          "method": "Paystack automatic card renewal", "status": "Successful",
                          "date": timezone.localdate(), "action_type": "renew"},
            )
            if created:
                expiry = max(timezone.localdate(), locked.expires_at or timezone.localdate()) + timedelta(days=30)
                locked.status, locked.payment_status = "active", "paid"
                locked.starts_at = locked.starts_at or timezone.localdate()
                locked.expires_at = locked.next_billing_date = expiry
                locked.save(update_fields=("status", "payment_status", "starts_at", "expires_at", "next_billing_date", "updated_at"))
        return
    if event.get("event") in {"subscription.disable", "subscription.not_renew"}:
        code = str(data.get("subscription_code", ""))
        OrganizationSubscription.objects.filter(paystack_subscription_code=code).update(auto_renew=False)


@login_required
@require_http_methods(["GET"])
def subscription_plans_api(request):
    plans = [dict(plan, test_mode_available=settings.ALLOW_TEST_SUBSCRIPTIONS) for plan in SUBSCRIPTION_PLANS]
    return JsonResponse(plans, safe=False)


@login_required
@require_http_methods(["GET"])
def subscription_current_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding first.", 409)
    subscription = _subscription_for(organization)
    if subscription.auto_renew and not (subscription.paystack_subscription_code and subscription.paystack_email_token):
        return _inventory_error("Paystack is still setting up automatic renewal. Wait briefly and try again.", 409)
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
    plan_code = _paystack_plan_code(plan["id"])
    if not plan_code:
        return _inventory_error(
            f"Paystack plan code for the {plan['name']} plan is not configured. Add PAYSTACK_{plan['id'].upper()}_PLAN_CODE in Railway.",
            503,
        )
    customer_email = str(organization.owner.email or organization.email or "").strip().lower()
    try:
        validate_email(customer_email)
    except ValidationError:
        return _inventory_error("A valid organization owner email is required before checkout.", 400)
    amount_kobo = int(Decimal(str(plan["price"])) * Decimal("100"))
    if amount_kobo <= 0 or Decimal(str(plan["price"])) != Decimal(str(plan["price"])).quantize(Decimal("0.01")):
        return _inventory_error("The selected plan has an invalid NGN amount.", 400)
    if not settings.PAYSTACK_SECRET_KEY:
        if settings.ALLOW_TEST_SUBSCRIPTIONS and plan["id"] == "pro":
            today = timezone.localdate()
            expires = today + timedelta(days=30)
            with transaction.atomic():
                subscription, _ = OrganizationSubscription.objects.select_for_update().get_or_create(
                    organization=organization
                )
                if subscription.auto_renew or subscription.paystack_subscription_code:
                    return _inventory_error("A Paystack renewal is already linked to this business. Use the Paystack cancellation flow instead of local test access.", 409)
                subscription.plan_id, subscription.plan_name, subscription.status = "pro", "Pro Plan", "active"
                subscription.price, subscription.currency, subscription.billing_interval = Decimal("15000"), "NGN", "monthly"
                subscription.customer_limit = None
                subscription.starts_at, subscription.expires_at, subscription.next_billing_date = today, expires, expires
                subscription.payment_status, subscription.payment_method, subscription.auto_renew = "test_mode", "Local Pro Feature Test (No Charge)", False
                subscription.save()
                reference = "RB-TEST-" + secrets.token_hex(6).upper()
                SubscriptionBillingRecord.objects.create(
                    organization=organization, reference=reference, invoice_no="", plan_id="pro",
                    plan_name="Pro Plan · Local feature test", amount=Decimal("0"), currency="NGN",
                    method="Local test access · no payment", status="Test", date=today,
                    period=f"{today.isoformat()} – {expires.isoformat()}", action_type="test",
                )
                OrganizationNotification.objects.get_or_create(
                    organization=organization, reference_key=f"local-pro-test:{reference}",
                    defaults={"type": "info", "category": "Subscription & Billing", "title": "Local Pro test access enabled",
                              "message": f"Pro features are available for testing until {expires.isoformat()}. No payment or renewal is active."},
                )
            return JsonResponse({"test_mode": True, "status": "Test", "reference": reference,
                                 "subscription": _subscription_json(organization, subscription),
                                 "detail": f"Local Pro feature access enabled through {expires.isoformat()}; no charge was made."}, status=201)
        return _inventory_error("Paystack is not configured. Add PAYSTACK_SECRET_KEY in Railway before checkout.", 503)
    reference = "RB-GW-" + secrets.token_hex(8).upper()
    selected_method = method or "Paystack card or bank transfer"
    record = SubscriptionBillingRecord.objects.create(organization=organization, reference=reference,
        invoice_no="", plan_id=plan["id"], plan_name=plan["name"] + " Plan (Monthly)",
        amount=plan["price"], method=selected_method, status="Pending",
        action_type=action, date=timezone.localdate())
    try:
        checkout_payload = {
            "email": customer_email,
            "amount": amount_kobo,
            "currency": "NGN",
            "reference": reference,
            "callback_url": settings.PAYSTACK_CALLBACK_URL or _app_absolute_url(request, reverse("paystack-callback")),
            "metadata": {"organization_id": organization.pk, "billing_record_id": record.pk, "plan_id": plan["id"]},
            # Let Paystack select the payment channels enabled on the
            # merchant account. Hard-coding bank_transfer caused initialization
            # to fail for accounts where that channel was not enabled, and a
            # recurring plan must remain attached for automatic renewal.
            "plan": plan_code,
        }
        try:
            checkout = _paystack_request("/transaction/initialize", method="POST", payload=checkout_payload)
        except PaystackRequestError as exc:
            # Some Paystack test/live accounts reject a plan when its amount
            # or currency does not exactly match the dashboard plan, or when
            # recurring plans are not enabled yet. Retry the same reference as
            # a one-time checkout so payment can still complete. The webhook
            # will only enable auto-renew when Paystack supplies a real
            # subscription code.
            logger.warning(
                "Paystack checkout failed organization=%s plan=%s plan_code=%s key_mode=%s status=%s provider_message=%s",
                organization.pk, plan["id"], plan_code,
                "live" if str(settings.PAYSTACK_SECRET_KEY or "").strip().startswith("sk_live_")
                else "test" if str(settings.PAYSTACK_SECRET_KEY or "").strip().startswith("sk_test_") else "unknown",
                exc.status_code, exc.provider_message,
            )
            if exc.status_code in {400, 404, 422} and checkout_payload.get("plan"):
                fallback_payload = dict(checkout_payload)
                fallback_payload.pop("plan", None)
                logger.warning("Paystack rejected recurring plan initialization; retrying one-time checkout for billing record %s", record.pk)
                checkout = _paystack_request("/transaction/initialize", method="POST", payload=fallback_payload)
            else:
                raise
    except PaystackRequestError as exc:
        record.status = "Failed"
        record.save(update_fields=["status"])
        provider_detail = f" Paystack says: {exc.provider_message}" if exc.provider_message else ""
        return _inventory_error(f"{exc}{provider_detail}", 503)
    return JsonResponse({"reference": record.reference, "organization_id": organization.pk,
        "organization_name": organization.name, "plan_id": plan["id"], "plan_name": plan["name"],
        "amount": plan["price"], "currency": "NGN", "payment_method": record.method,
        "action_type": action, "status": "Pending", "checkout_url": checkout.get("authorization_url"),
        "detail": "Complete secure checkout on Paystack. Monthly renewals begin only after successful authorization."}, status=201)


@login_required
@require_http_methods(["GET"])
def subscription_verify_api(request, reference):
    organization = _inventory_org(request)
    if organization is None or not _can(request, "subscription"):
        return _inventory_error("Only an organization administrator can verify billing.", 403)
    record = SubscriptionBillingRecord.objects.filter(organization=organization, reference=reference).first()
    if record is None:
        return _inventory_error("Billing reference was not found.", 404)
    try:
        record, subscription = _verify_and_activate_paystack_record(organization, reference)
    except RuntimeError as exc:
        return _inventory_error(str(exc), 503)
    except ValueError as exc:
        return _inventory_error(str(exc), 400)
    return JsonResponse({"verified": record.status == "Successful", "status": record.status,
                         "record": _billing_json(record), "subscription": _subscription_json(organization, subscription),
                         "detail": ""})


@require_http_methods(["GET"])
def paystack_callback(request):
    """Server-side Paystack return URL; webhook remains the durable confirmation path."""
    reference = str(request.GET.get("reference") or request.GET.get("trxref") or "").strip()
    if reference:
        record = SubscriptionBillingRecord.objects.filter(reference=reference).select_related("organization").first()
        if record:
            try:
                _verify_and_activate_paystack_record(record.organization, reference)
            except (RuntimeError, ValueError):
                logger.exception("Paystack callback verification failed for %s", reference)
    return redirect(f"{reverse('subscription')}?reference={reference}&payment=callback")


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
    if subscription.auto_renew and not (subscription.paystack_subscription_code and subscription.paystack_email_token):
        return _inventory_error("Paystack is still setting up automatic renewal. Wait briefly and try again.", 409)
    if subscription.paystack_subscription_code and subscription.paystack_email_token:
        try:
            _paystack_request("/subscription/disable", method="POST", payload={
                "code": subscription.paystack_subscription_code,
                "token": subscription.paystack_email_token,
            })
        except RuntimeError as exc:
            return _inventory_error(str(exc), 503)
    subscription.auto_renew = False
    if subscription.status == "active" and subscription.expires_at and subscription.expires_at >= timezone.localdate():
        subscription.payment_status = "cancelled_at_period_end"
    else:
        subscription.status, subscription.payment_status = "cancelled", "cancelled"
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


@csrf_exempt
@require_http_methods(["POST"])
def paystack_webhook(request):
    """Verify Paystack webhook signatures before idempotent event processing."""
    if not settings.PAYSTACK_WEBHOOK_SECRET and not settings.PAYSTACK_SECRET_KEY:
        return JsonResponse({"detail": "Paystack webhook is not configured."}, status=503)
    raw_body = request.body
    legacy_signature = request.headers.get("X-Paystack-Signature", "")
    modern_signature = request.headers.get("Paystack-Signature", "")
    valid_signature = False
    if legacy_signature:
        expected = hmac.new(settings.PAYSTACK_SECRET_KEY.encode(), raw_body, hashlib.sha512).hexdigest()
        valid_signature = hmac.compare_digest(legacy_signature, expected)
    elif modern_signature:
        if not settings.PAYSTACK_WEBHOOK_SECRET:
            return JsonResponse({"detail": "Paystack webhook signature secret is not configured."}, status=503)
        timestamp, supplied = None, modern_signature
        for part in modern_signature.split(","):
            key, separator, value = part.partition("=")
            if separator and key.strip().lower() in {"t", "timestamp"}:
                timestamp = value.strip()
            elif separator and key.strip().lower() in {"v1", "signature", "sig"}:
                supplied = value.strip()
        signed_payload = f"{timestamp}.{raw_body.decode('utf-8')}".encode() if timestamp else raw_body
        expected = hmac.new(settings.PAYSTACK_WEBHOOK_SECRET.encode(), signed_payload, hashlib.sha512).hexdigest()
        valid_signature = bool(supplied) and hmac.compare_digest(supplied, expected)
        if valid_signature and timestamp:
            try:
                valid_signature = abs(int(time.time()) - int(timestamp)) <= settings.PAYSTACK_WEBHOOK_TOLERANCE_SECONDS
            except ValueError:
                valid_signature = False
    if not valid_signature:
        return JsonResponse({"detail": "Invalid Paystack signature."}, status=401)
    try:
        event = json.loads(raw_body or b"{}")
        if not isinstance(event, dict):
            return JsonResponse({"detail": "Invalid event body."}, status=400)
        _process_paystack_webhook(event)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return JsonResponse({"detail": "Invalid event body."}, status=400)
    except (RuntimeError, ValueError):
        logger.exception("Could not process Paystack event")
        return JsonResponse({"detail": "Event processing failed; Paystack may retry."}, status=500)
    return JsonResponse({"received": True})


def _notification_json(notification):
    return {"id": str(notification.pk), "type": notification.type, "category": notification.category,
            "title": notification.title, "message": notification.message,
            "customerId": str(notification.customer_id) if notification.customer_id else "",
            "read": notification.is_read, "timestamp": timezone.localtime(notification.created_at).strftime("%d %b %Y %H:%M")}


def _sync_inventory_stock_notification(product):
    """Keep one actionable in-app alert per product, reopening it on a new low-stock event."""
    reference_key = f"inventory-stock:{product.pk}"
    existing = OrganizationNotification.objects.filter(
        organization=product.organization, reference_key=reference_key
    ).first()
    if not _has_basic_entitlements(product.organization):
        if existing and not existing.is_read:
            existing.is_read = True
            existing.save(update_fields=["is_read"])
        return
    is_out = product.quantity <= 0
    is_low = not is_out and product.quantity <= product.low_stock_threshold
    if not is_out and not is_low:
        if existing and not existing.is_read:
            existing.is_read = True
            existing.save(update_fields=["is_read"])
        return

    title = "Product out of stock" if is_out else "Low stock alert"
    kind = "danger" if is_out else "warning"
    message = (
        f"{product.name} is out of stock. Restock it to keep sales moving."
        if is_out else
        f"{product.name} is low: {product.quantity:g} {product.unit} remain (reorder threshold: {product.low_stock_threshold:g})."
    )
    if existing is None:
        OrganizationNotification.objects.create(
            organization=product.organization, reference_key=reference_key, type=kind,
            category="Inventory", title=title, message=message[:1000],
        )
    elif existing.is_read:
        existing.type = kind
        existing.category = "Inventory"
        existing.title = title
        existing.message = message[:1000]
        existing.is_read = False
        existing.created_at = timezone.now()
        existing.save(update_fields=["type", "category", "title", "message", "is_read", "created_at"])
    elif (existing.type, existing.title, existing.message) != (kind, title, message[:1000]):
        existing.type = kind
        existing.title = title
        existing.message = message[:1000]
        existing.save(update_fields=["type", "title", "message"])


def _ensure_notifications(organization):
    for product in InventoryProduct.objects.filter(organization=organization, is_active=True):
        _sync_inventory_stock_notification(product)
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
        products = InventoryProduct.objects.filter(organization=organization, is_active=True).prefetch_related("location_stocks__location")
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
        main_location, _ = InventoryLocation.objects.get_or_create(organization=organization, name="Main Shop")
        if quantity:
            StockMovement.objects.create(product=product, organization=organization, location=main_location, movement_type="initial", quantity=quantity, previous_quantity=0, new_quantity=quantity, note="Initial stock on product creation", actor_name=request.user.get_full_name() or request.user.email)
        InventoryLocationStock.objects.create(location=main_location, product=product, quantity=quantity)
        _sync_inventory_stock_notification(product)
        _audit_event(request, organization, "inventory_product_created", "InventoryProduct", product.pk, sku,
                     after={"name": name, "sku": sku, "quantity": float(quantity), "cost_price": float(cost_price), "selling_price": float(selling_price)})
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
    products = InventoryProduct.objects.filter(organization=organization, is_active=True).prefetch_related("location_stocks__location")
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
    product = InventoryProduct.objects.filter(organization=organization, pk=product_id, is_active=True).prefetch_related("location_stocks__location").first()
    if product is None:
        return _inventory_error("Product was not found in this organization.", 404)
    if request.method == "GET":
        return JsonResponse(_inventory_product_json(product))
    if request.method == "DELETE":
        before = {"name": product.name, "sku": product.sku, "quantity": float(product.quantity), "is_active": True}
        product.is_active = False
        product.save(update_fields=["is_active", "updated_at"])
        OrganizationNotification.objects.filter(
            organization=organization, reference_key=f"inventory-stock:{product.pk}", is_read=False
        ).update(is_read=True)
        _audit_event(request, organization, "inventory_product_archived", "InventoryProduct", product.pk, product.sku, before=before, after={"is_active": False})
        return JsonResponse({"id": product.pk, "archived": True})
    payload, error = _read_json_payload(request)
    if error:
        return error
    before = {"name": product.name, "sku": product.sku, "category": product.category, "supplier": product.supplier,
              "cost_price": float(product.cost_price), "selling_price": float(product.selling_price),
              "low_stock_threshold": float(product.low_stock_threshold)}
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
    _sync_inventory_stock_notification(product)
    after = {"name": product.name, "sku": product.sku, "category": product.category, "supplier": product.supplier,
             "cost_price": float(product.cost_price), "selling_price": float(product.selling_price),
             "low_stock_threshold": float(product.low_stock_threshold)}
    if before != after:
        _audit_event(request, organization, "inventory_product_updated", "InventoryProduct", product.pk, product.sku, before=before, after=after)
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
    location_id = payload.get("location_id")
    if location_id not in (None, "") and not _has_pro_entitlements(organization):
        return _inventory_error("Multi-location stock is available on Pro only.", 403)
    with transaction.atomic():
        product = InventoryProduct.objects.select_for_update().filter(organization=organization, pk=product_id, is_active=True).first()
        if product is None:
            return _inventory_error("Product was not found in this organization.", 404)
        if location_id:
            location = InventoryLocation.objects.filter(organization=organization, pk=location_id, is_active=True).first()
        else:
            location, _ = InventoryLocation.objects.get_or_create(organization=organization, name="Main Shop")
        if location is None:
            return _inventory_error("Select an active inventory location in this organization.", 404)
        location_stock, _ = InventoryLocationStock.objects.select_for_update().get_or_create(location=location, product=product)
        location_previous = location_stock.quantity
        location_new = location_previous + amount if movement == "add" else location_previous - amount
        if location_new < 0:
            return _inventory_error(f"Insufficient stock at {location.name}. Available quantity: {location_previous}.")
        previous = product.quantity
        new_quantity = previous + amount if movement == "add" else previous - amount
        location_stock.quantity = location_new
        location_stock.save(update_fields=["quantity", "updated_at"])
        product.quantity = new_quantity
        product.save(update_fields=["quantity", "updated_at"])
        StockMovement.objects.create(product=product, organization=organization, location=location, movement_type=movement, quantity=amount, previous_quantity=location_previous, new_quantity=location_new, note=note or ("Restocked inventory" if movement == "add" else "Stock dispatched / removed"), actor_name=request.user.get_full_name() or request.user.email)
        _sync_inventory_stock_notification(product)
        _audit_event(request, organization, f"stock_{movement}", "InventoryProduct", product.pk, product.sku,
                     before={"quantity": float(previous), "location_quantity": float(location_previous)},
                     after={"quantity": float(new_quantity), "location_quantity": float(location_new),
                            "location": location.name, "movement": movement, "amount": float(amount)}, reason=note)
    return JsonResponse(_inventory_product_json(product))


@login_required
@require_http_methods(["GET", "POST"])
def inventory_locations_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding first.", 409)
    denied = _pro_denied(organization)
    if denied:
        return denied
    if not _can(request, "inventory"):
        return _inventory_error("Your role cannot manage inventory locations.", 403)
    if request.method == "GET":
        rows = InventoryLocation.objects.filter(organization=organization, is_active=True).order_by("name")
        return JsonResponse([{"id": row.pk, "name": row.name, "address": row.address,
                              "stock": [{"product_id": stock.product_id, "product": stock.product.name, "quantity": float(stock.quantity), "unit": stock.product.unit}
                                        for stock in row.stock_rows.select_related("product").filter(product__is_active=True).order_by("product__name")]}
                             for row in rows], safe=False)
    payload, error = _read_json_payload(request)
    if error:
        return error
    name = str(payload.get("name", "")).strip()
    address = str(payload.get("address", "")).strip()
    if not 2 <= len(name) <= 120 or len(address) > 300:
        return _inventory_error("Enter a location name between 2 and 120 characters and a valid address.")
    if InventoryLocation.objects.filter(organization=organization, name__iexact=name).exists():
        return _inventory_error("A location with that name already exists.", 409)
    location = InventoryLocation.objects.create(organization=organization, name=name, address=address)
    _audit_event(request, organization, "inventory_location_created", "InventoryLocation", location.pk, name, after={"name": name, "address": address})
    return JsonResponse({"id": location.pk, "name": location.name, "address": location.address, "stock": []}, status=201)


@login_required
@require_http_methods(["GET", "POST"])
def inventory_transfers_api(request):
    organization = _inventory_org(request)
    if organization is None:
        return _inventory_error("Complete organization onboarding first.", 409)
    denied = _pro_denied(organization)
    if denied:
        return denied
    if not _can(request, "inventory"):
        return _inventory_error("Your role cannot transfer stock between locations.", 403)
    if request.method == "GET":
        rows = StockTransfer.objects.filter(organization=organization).select_related("product", "source", "destination", "actor")[:500]
        return JsonResponse([{"id": row.pk, "product": row.product.name, "product_id": row.product_id,
                              "source": row.source.name, "source_id": row.source_id, "destination": row.destination.name,
                              "destination_id": row.destination_id, "quantity": float(row.quantity), "note": row.note,
                              "actor": row.actor.get_full_name() or row.actor.email if row.actor else "Former user",
                              "created_at": timezone.localtime(row.created_at).isoformat()} for row in rows], safe=False)
    payload, error = _read_json_payload(request)
    if error:
        return error
    try:
        product_id = int(payload.get("product_id"))
        source_id = int(payload.get("source_id"))
        destination_id = int(payload.get("destination_id"))
        amount = Decimal(str(payload.get("quantity", "")))
    except Exception:
        return _inventory_error("Choose a product and source/destination locations, and enter a valid transfer quantity.")
    note = str(payload.get("note", "")).strip()
    if not _fits_decimal(amount, 14, 3) or amount <= 0 or source_id == destination_id or len(note) > 300:
        return _inventory_error("Transfer quantity must be positive; choose two different locations and a note under 300 characters.")
    with transaction.atomic():
        product = InventoryProduct.objects.select_for_update().filter(organization=organization, pk=product_id, is_active=True).first()
        source = InventoryLocation.objects.filter(organization=organization, pk=source_id, is_active=True).first()
        destination = InventoryLocation.objects.filter(organization=organization, pk=destination_id, is_active=True).first()
        if not product or not source or not destination:
            return _inventory_error("Product or location was not found in this organization.", 404)
        source_stock, _ = InventoryLocationStock.objects.select_for_update().get_or_create(location=source, product=product)
        destination_stock, _ = InventoryLocationStock.objects.select_for_update().get_or_create(location=destination, product=product)
        if source_stock.quantity < amount:
            return _inventory_error(f"Insufficient stock at {source.name}; available quantity: {source_stock.quantity}.", 409)
        before = {"source_quantity": float(source_stock.quantity), "destination_quantity": float(destination_stock.quantity)}
        source_stock.quantity -= amount
        destination_stock.quantity += amount
        source_stock.save(update_fields=["quantity", "updated_at"])
        destination_stock.save(update_fields=["quantity", "updated_at"])
        actor_name = request.user.get_full_name() or request.user.email
        StockMovement.objects.create(
            product=product, organization=organization, location=source, movement_type="remove",
            quantity=amount, previous_quantity=before["source_quantity"],
            new_quantity=source_stock.quantity, note=f"Transfer to {destination.name}"[:300],
            actor_name=actor_name,
        )
        StockMovement.objects.create(
            product=product, organization=organization, location=destination, movement_type="add",
            quantity=amount, previous_quantity=before["destination_quantity"],
            new_quantity=destination_stock.quantity, note=f"Transfer from {source.name}"[:300],
            actor_name=actor_name,
        )
        transfer = StockTransfer.objects.create(organization=organization, product=product, source=source, destination=destination, quantity=amount, note=note, actor=request.user)
        _audit_event(request, organization, "stock_transferred", "StockTransfer", transfer.pk, product.sku,
                     before=before, after={"source_quantity": float(source_stock.quantity), "destination_quantity": float(destination_stock.quantity), "quantity": float(amount)}, reason=note)
    return JsonResponse({"id": transfer.pk, "product": product.name, "source": source.name, "destination": destination.name, "quantity": float(amount)}, status=201)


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
    history = [{"id": row.pk, "type": row.movement_type, "change": float(row.quantity) * (-1 if row.movement_type == "remove" else 1), "previous_qty": float(row.previous_quantity), "new_qty": float(row.new_quantity), "location": row.location.name if row.location else "Main Shop", "note": row.note, "date": row.created_at.isoformat(), "actor": row.actor_name} for row in product.stock_movements.select_related("location")]
    return JsonResponse(history, safe=False)


def _customer_balance(customer, today=None):
    today = today or timezone.localdate()
    entries = list(LedgerEntry.objects.filter(organization_id=customer.organization_id, customer=customer, status="Posted"))
    sales = sum((e.debit for e in entries if e.entry_type == LedgerEntry.SALE), Decimal("0"))
    payments = sum((e.credit for e in entries if e.entry_type == LedgerEntry.PAYMENT), Decimal("0"))
    reversed_payments = sum((e.debit for e in entries if e.entry_type == LedgerEntry.ADJUSTMENT and e.details.get("direction") == "DEBIT_INCREASE_DEBT"), Decimal("0"))
    payments = max(Decimal("0"), payments - reversed_payments)
    balance = max(Decimal("0"), sum((e.debit - e.credit for e in entries), Decimal("0")))
    overdue = sum((Decimal(str(invoice["remainingBalance"])) for invoice in _invoice_summaries(customer.organization, customer.pk) if invoice.get("dueDate") and invoice["dueDate"] < today.isoformat()), Decimal("0"))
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
    _audit_event(request, organization, "customer_created", "Customer", customer.pk, customer.business_name,
                 after=_customer_json(customer))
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
    before = _customer_json(customer)
    if request.method == "DELETE":
        if request.user.pk != organization.owner_id:
            return _inventory_error("Only the business owner can archive a customer account.", 403)
        customer.is_active = False
        customer.save(update_fields=["is_active"])
        _audit_event(request, organization, "customer_archived", "Customer", customer.pk, customer.business_name,
                     before=before, after={**before, "is_active": False})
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
    _audit_event(request, organization, "customer_updated", "Customer", customer.pk, customer.business_name,
                 before=before, after=_customer_json(customer))
    return JsonResponse(_customer_json(customer))


def _invoice_summaries(organization, customer_id=None):
    sales = LedgerEntry.objects.filter(organization=organization, entry_type=LedgerEntry.SALE, status="Posted").select_related("customer")
    if customer_id:
        sales = sales.filter(customer_id=customer_id)
    entries = list(sales)
    paid_by_invoice = {}
    for payment in LedgerEntry.objects.filter(organization=organization, entry_type__in=(LedgerEntry.PAYMENT, LedgerEntry.ADJUSTMENT), status="Posted"):
        payment_details = payment.details if isinstance(payment.details, dict) else {}
        allocations = payment_details.get("allocations", [])
        if not isinstance(allocations, list):
            continue
        for allocation in allocations:
            if not isinstance(allocation, dict):
                continue
            key = str(allocation.get("invoiceId", ""))
            paid_by_invoice[key] = paid_by_invoice.get(key, Decimal("0")) + Decimal(str(allocation.get("amount", 0)))
    invoices = []
    for entry in entries:
        entry_details = entry.details if isinstance(entry.details, dict) else {}
        invoice_data = entry_details.get("invoice", {})
        invoice = dict(invoice_data) if isinstance(invoice_data, dict) else {}
        invoice_id = invoice.get("id")
        if not invoice_id:
            continue
        paid = min(entry.debit, max(Decimal("0"), paid_by_invoice.get(str(invoice_id), Decimal("0"))))
        remaining = max(Decimal("0"), entry.debit - paid)
        is_overdue = bool(remaining and entry.due_date and entry.due_date < timezone.localdate())
        invoice.update({"customerId": str(entry.customer_id), "customerName": entry.customer.business_name, "owingSince": timezone.localtime(entry.posted_at).isoformat(), "totalAmount": float(entry.debit), "amountPaid": float(paid), "remainingBalance": float(remaining), "status": "Paid" if remaining == 0 else "Overdue" if is_overdue else "Partially Paid" if paid else "Unpaid"})
        invoices.append(invoice)
    return invoices


def _send_customer_email(customer, subject, body):
    if not customer.email:
        return False
    try:
        return _send_application_email(subject, body, customer.email) == 1
    except Exception:
        logger.exception("Could not deliver customer email to %s.", customer.email)
        return False


def _termii_phone_number(customer, organization):
    digits = re.sub(r"\D", "", customer.phone or "")
    if not digits:
        return ""
    if (customer.phone or "").strip().startswith("+"):
        return digits
    country_codes = {"Nigeria": "234", "Kenya": "254", "Ghana": "233", "South Africa": "27", "United Kingdom": "44", "United States": "1"}
    code = country_codes.get(organization.country, "234")
    if digits.startswith(code):
        return digits
    return code + digits.lstrip("0")


def _send_customer_sms(customer, organization, text):
    if not settings.TERMII_API_KEY or not settings.TERMII_BASE_URL or not settings.TERMII_SENDER_ID:
        logger.warning("SMS reminder skipped: Termii is not configured.")
        return False
    phone = _termii_phone_number(customer, organization)
    if not phone:
        return False
    if settings.TERMII_SMS_CHANNEL not in {"dnd", "generic"}:
        logger.error("Invalid TERMII_SMS_CHANNEL configuration.")
        return False
    request = urllib.request.Request(
        f"{settings.TERMII_BASE_URL}/api/sms/send",
        data=json.dumps({"api_key": settings.TERMII_API_KEY, "to": phone,
                         "from": settings.TERMII_SENDER_ID, "sms": text[:900],
                         "type": "plain", "channel": settings.TERMII_SMS_CHANNEL}).encode(),
        headers={"Content-Type": "application/json"}, method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            result = json.loads(response.read().decode())
        return response.status < 300 and str(result.get("code", "")).lower() == "ok"
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
        logger.exception("Could not send Termii SMS for customer id %s.", customer.pk)
        return False


def _send_customer_notice(organization, customer, subject, body, sms_text):
    preferences = {**DEFAULT_ORG_SETTINGS, **(organization.app_settings or {})}
    sent = False
    if customer.email and preferences.get("emailNotifications", True):
        sent = _send_customer_email(customer, subject, body) or sent
    if customer.phone and preferences.get("smsPaymentAlerts", True):
        sent = _send_customer_sms(customer, organization, sms_text) or sent
    if customer.phone and preferences.get("whatsappPaymentAlerts", True) and _has_pro_entitlements(organization):
        sent = _send_customer_whatsapp_template(customer, organization, sms_text, thank_you=subject.lower().startswith("thank you")) or sent
    return sent


def _send_customer_whatsapp_template(customer, organization, text, thank_you=False):
    if not settings.WHATSAPP_ACCESS_TOKEN or not settings.WHATSAPP_PHONE_NUMBER_ID:
        return False
    phone = _termii_phone_number(customer, organization)
    if not phone:
        return False
    template_name = settings.WHATSAPP_THANK_YOU_TEMPLATE_NAME if thank_you else settings.WHATSAPP_REMINDER_TEMPLATE_NAME
    request = urllib.request.Request(
        f"https://graph.facebook.com/{settings.WHATSAPP_API_VERSION}/{settings.WHATSAPP_PHONE_NUMBER_ID}/messages",
        data=json.dumps({
            "messaging_product": "whatsapp", "to": phone, "type": "template",
            "template": {"name": template_name, "language": {"code": "en"},
                         "components": [{"type": "body", "parameters": [{"type": "text", "text": customer.full_name[:200]}, {"type": "text", "text": organization.name[:200]}, {"type": "text", "text": text[:900]}]}]},
        }).encode(),
        headers={"Authorization": f"Bearer {settings.WHATSAPP_ACCESS_TOKEN}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            result = json.loads(response.read().decode())
        return response.status < 300 and bool(result.get("messages"))
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
        logger.exception("Could not deliver WhatsApp template to customer id %s.", customer.pk)
        return False


def _format_email_amount(amount, currency):
    return f"{currency} {Decimal(str(amount)):,.2f}"


def _send_customer_invoice_reminder(organization, customer, invoices, today=None):
    if not _has_pro_entitlements(organization):
        return False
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
    earliest_due = min(date.fromisoformat(row["dueDate"]) for row in invoices)
    if earliest_due < today:
        timing = f"{(today - earliest_due).days} day(s) overdue"
    elif earliest_due == today:
        timing = "due today"
    else:
        timing = f"due in {(earliest_due - today).days} day(s)"
    sms_text = (f"{organization.name}: {customer.full_name}, your outstanding balance is "
                f"{_format_email_amount(total_due, organization.currency)} across {len(invoices)} invoice(s); {timing}. "
                f"Please pay or contact {organization.phone}.")
    return _send_customer_notice(organization, customer, subject, body, sms_text)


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
    sms_text = (f"{organization.name}: thank you {customer.full_name} for your payment of "
                f"{_format_email_amount(total_paid, organization.currency)}. "
                f"Remaining account balance: {_format_email_amount(remaining_balance, organization.currency)}.")
    return _send_customer_notice(organization, customer, subject, body, sms_text)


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
    is_pro = _has_pro_entitlements(organization)
    is_owner = request.user.pk == organization.owner_id
    audit_reason = str(payload.get("auditReason", "")).strip()
    if is_pro and sale_date < timezone.localdate():
        if not is_owner:
            return _inventory_error("Pro backdate lock: staff can only post credit sales dated today or later.", 403)
        if len(audit_reason) < 6:
            return _inventory_error("Enter a reason of at least 6 characters to backdate this Pro credit sale.")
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
        if not description or len(description) > 200 or not _fits_decimal(quantity, 10, 3) or quantity <= 0 or not _fits_decimal(unit_price, 14, 2) or unit_price < 0:
            return _inventory_error("Each sale line needs a description, positive quantity, and nonnegative price within limits.")
        line_total = (quantity * unit_price).quantize(Decimal("0.01"))
        total += line_total
        product_id = row.get("productId")
        product = None
        if product_id not in (None, ""):
            try:
                product = InventoryProduct.objects.filter(organization=organization, pk=int(product_id), is_active=True).first()
            except (TypeError, ValueError):
                product = None
            if product is None:
                return _inventory_error("A sale item refers to an invalid inventory product.")
        else:
            product = InventoryProduct.objects.filter(organization=organization, is_active=True, name__iexact=description).first()
        cost_unit = product.cost_price if product else Decimal("0")
        cost_total = (quantity * cost_unit).quantize(Decimal("0.01"))
        items.append({"description": description, "qty": float(quantity), "unitPrice": float(unit_price), "total": float(line_total),
                      "productId": product.pk if product else None, "costUnitPrice": float(cost_unit),
                      "costTotal": float(cost_total), "costKnown": bool(product), "_quantity": quantity})
    if total <= 0 or not _fits_decimal(total, 14, 2):
        return _inventory_error("Credit sale total must be greater than zero and within supported limits.")
    with transaction.atomic():
        customer = Customer.objects.select_for_update().get(pk=customer.pk, organization=organization)
        snapshot = _customer_balance(customer)
        app_settings = {**DEFAULT_ORG_SETTINGS, **(organization.app_settings or {})}
        exceeds_limit = snapshot["balance"] + total > customer.credit_limit and (is_pro or app_settings["blockOnExceedLimit"])
        has_overdue_debt = is_pro and any(
            row["remainingBalance"] > 0 and row.get("dueDate") and date.fromisoformat(row["dueDate"]) < timezone.localdate()
            for row in _invoice_summaries(organization, customer.pk)
        )
        override_used = False
        if exceeds_limit or has_overdue_debt:
            override_pin = payload.get("ownerOverridePin", "")
            locked_organization = Organization.objects.select_for_update().get(pk=organization.pk)
            now = timezone.now()
            if locked_organization.credit_override_pin_locked_until and locked_organization.credit_override_pin_locked_until > now:
                return _inventory_error("Owner PIN is temporarily locked after repeated incorrect attempts. Set a new PIN in Organization Settings or try again later.", 429)
            if not locked_organization.credit_override_pin_hash and is_owner:
                return _inventory_error("Configure an owner override PIN in Organization Settings before overriding this credit block.", 409)
            allowed_override = (
                is_pro and is_owner and bool(locked_organization.credit_override_pin_hash)
                and isinstance(override_pin, str) and check_password(override_pin, locked_organization.credit_override_pin_hash)
            )
            if not allowed_override:
                if is_pro and is_owner and locked_organization.credit_override_pin_hash and isinstance(override_pin, str) and override_pin:
                    failed_attempts = locked_organization.credit_override_pin_failed_attempts + 1
                    lock_until = now + timedelta(minutes=15) if failed_attempts >= 5 else None
                    if lock_until:
                        failed_attempts = 0
                    locked_organization.credit_override_pin_failed_attempts = failed_attempts
                    locked_organization.credit_override_pin_locked_until = lock_until
                    locked_organization.save(update_fields=["credit_override_pin_failed_attempts", "credit_override_pin_locked_until", "updated_at"])
                    _audit_event(request, organization, "credit_override_pin_failed", "Organization", organization.pk,
                                 customer.business_name, before={"failed_attempts": failed_attempts - 1},
                                 after={"failed_attempts": failed_attempts, "locked_until": lock_until}, reason="Credit override rejected")
                    if lock_until:
                        return _inventory_error("Owner PIN is temporarily locked for 15 minutes after 5 incorrect attempts.", 429)
                if has_overdue_debt:
                    return _inventory_error("Credit sale blocked: this customer has overdue invoices. Only the business owner can override using the configured Pro PIN.", 409)
                return _inventory_error("This sale would exceed the customer's credit limit. Only the business owner can override using the configured Pro PIN.", 409)
            if locked_organization.credit_override_pin_failed_attempts or locked_organization.credit_override_pin_locked_until:
                locked_organization.credit_override_pin_failed_attempts = 0
                locked_organization.credit_override_pin_locked_until = None
                locked_organization.save(update_fields=["credit_override_pin_failed_attempts", "credit_override_pin_locked_until", "updated_at"])
            override_used = True
        invoice_id = str(app_settings["invoicePrefix"]) + "-" + secrets.token_hex(5).upper()
        sale_ref = str(payload.get("saleRef", "")).strip()[:40] or "CS-" + secrets.token_hex(4).upper()
        existing = payload.get("invoiceId")
        if existing:
            invoice_id = str(existing).strip()[:40]
        if not invoice_id or LedgerEntry.objects.filter(organization=organization, reference=invoice_id).exists():
            return _inventory_error("That invoice number is already in use or invalid. Choose a different invoice number.", 409)
        # Credit sales that reference catalog goods must also remove those goods
        # from stock. Do this inside the ledger transaction so neither side can
        # be saved without the other.
        sold_by_product = defaultdict(lambda: Decimal("0"))
        for item in items:
            if item["productId"] is not None:
                sold_by_product[item["productId"]] += item["_quantity"]
        locked_products = {}
        location_rows_by_product = {}
        tracked_by_product = {}
        # Lock and validate every referenced item first. No inventory mutation
        # happens until the whole sale is known to be fulfillable.
        for product_id, sold_quantity in sorted(sold_by_product.items()):
            product = InventoryProduct.objects.select_for_update().filter(
                organization=organization, pk=product_id, is_active=True
            ).first()
            if product is None:
                return _inventory_error("An inventory product in this sale is no longer available.", 409)
            if product.quantity < sold_quantity:
                return _inventory_error(
                    f"Insufficient stock for {product.name}. Available: {product.quantity:g} {product.unit}; "
                    f"requested: {sold_quantity:g} {product.unit}.", 409
                )
            rows = list(
                InventoryLocationStock.objects.select_for_update()
                .filter(product=product, location__organization=organization, location__is_active=True)
                .select_related("location").order_by("location__name", "location_id")
            )
            tracked_total = sum((row.quantity for row in rows), Decimal("0"))
            if tracked_total > product.quantity:
                return _inventory_error(
                    f"Stock records for {product.name} do not reconcile. Review its location quantities before selling.", 409
                )
            locked_products[product_id] = product
            location_rows_by_product[product_id] = rows
            tracked_by_product[product_id] = tracked_total
        stock_changes = []
        for product_id, sold_quantity in sold_by_product.items():
            product = locked_products[product_id]
            previous_total = product.quantity
            # Older catalog rows may predate location tracking. Attach their
            # current total to Main Shop the first time a sale consumes them.
            location_rows = location_rows_by_product[product_id]
            tracked_total = tracked_by_product[product_id]
            if not location_rows:
                main_location, _ = InventoryLocation.objects.get_or_create(organization=organization, name="Main Shop")
                location_rows = [InventoryLocationStock.objects.create(location=main_location, product=product, quantity=previous_total)]
            elif tracked_total < previous_total:
                main_location = next((row.location for row in location_rows if row.location.name == "Main Shop"), None)
                if main_location is None:
                    main_location, _ = InventoryLocation.objects.get_or_create(organization=organization, name="Main Shop")
                main_row, _ = InventoryLocationStock.objects.select_for_update().get_or_create(
                    location=main_location, product=product
                )
                main_row.quantity += previous_total - tracked_total
                main_row.save(update_fields=["quantity", "updated_at"])
                if main_row not in location_rows:
                    location_rows.append(main_row)
            remaining_to_allocate = sold_quantity
            for location_stock in location_rows:
                if remaining_to_allocate <= 0:
                    break
                deducted = min(location_stock.quantity, remaining_to_allocate)
                if deducted <= 0:
                    continue
                location_previous = location_stock.quantity
                location_stock.quantity -= deducted
                location_stock.save(update_fields=["quantity", "updated_at"])
                StockMovement.objects.create(
                    product=product, organization=organization, location=location_stock.location,
                    movement_type="remove", quantity=deducted,
                    previous_quantity=location_previous, new_quantity=location_stock.quantity,
                    note=f"Credit sale {sale_ref}",
                    actor_name=request.user.get_full_name() or request.user.email,
                )
                remaining_to_allocate -= deducted
            if remaining_to_allocate > 0:
                # The preflight validated the aggregate and reconciled any
                # legacy untracked quantity above, so this indicates a race or
                # corrupt location ledger and must roll back the complete sale.
                raise IntegrityError(f"Unable to allocate {product.name} stock across inventory locations.")
            product.quantity = previous_total - sold_quantity
            product.save(update_fields=["quantity", "updated_at"])
            _sync_inventory_stock_notification(product)
            _audit_event(request, organization, "inventory_stock_sold", "InventoryProduct", product.pk, product.sku,
                         before={"quantity": float(previous_total)},
                         after={"quantity": float(product.quantity), "sold": float(sold_quantity), "sale_ref": sale_ref})
            stock_changes.append({"productId": product.pk, "quantity": float(product.quantity)})
        for item in items:
            item.pop("_quantity", None)
        details = {"invoice": {"id": invoice_id, "saleRef": sale_ref, "issueDate": sale_date.isoformat(), "dueDate": due_date.isoformat(), "items": items, "totalAmount": float(total), "amountPaid": 0, "remainingBalance": float(total), "status": "Unpaid", "notes": str(payload.get("notes", ""))[:1000]}, "recorded_by": request.user.email, "credit_override_used": override_used, "override_reason": audit_reason if override_used else ""}
        entry = LedgerEntry.objects.create(organization=organization, customer=customer, reference=invoice_id, entry_type=LedgerEntry.SALE, description=f"Credit sale {sale_ref}", debit=total, due_date=due_date, posted_at=timezone.make_aware(timezone.datetime.combine(sale_date, timezone.datetime.min.time())), details=details)
        _audit_event(request, organization, "credit_sale_created", "LedgerEntry", entry.pk, invoice_id,
                     before={"customer_balance": snapshot["balance"], "overdue_balance": snapshot["overdue"]},
                     after=details["invoice"], reason=audit_reason or ("Owner PIN override" if override_used else ""))
        reminder_time = timezone.now()
        first_reminder_date = due_date - timedelta(days=3)
        InvoiceReminder.objects.create(
            organization=organization, customer=customer, invoice_id=invoice_id,
            owing_since=entry.posted_at,
            next_reminder_at=timezone.make_aware(timezone.datetime.combine(first_reminder_date, timezone.datetime.min.time())),
        )
    invoice = next(item for item in _invoice_summaries(organization, customer.pk) if item["id"] == invoice_id)
    return JsonResponse({"invoice": invoice, "transaction": _ledger_json(entry), "customer": _customer_json(customer), "inventoryChanges": stock_changes}, status=201)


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
    is_pro = _has_pro_entitlements(organization)
    is_owner = request.user.pk == organization.owner_id
    audit_reason = str(payload.get("auditReason", "")).strip()
    if is_pro and payment_date < timezone.localdate():
        if not is_owner:
            return _inventory_error("Pro backdate lock: staff can only post payments dated today.", 403)
        if len(audit_reason) < 6:
            return _inventory_error("Enter a reason of at least 6 characters to backdate this payment.")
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
        _audit_event(request, organization, "payment_created", "LedgerEntry", entry.pk, receipt,
                     before={"customer_balance": snapshot["balance"]},
                     after={"amount": float(amount), "date": payment_date.isoformat(), "remaining_balance": float(snapshot["balance"] - amount)},
                     reason=audit_reason)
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
                    "next_reminder_at": timezone.make_aware(datetime.combine(date.fromisoformat(invoice_after["dueDate"]) - timedelta(days=3), datetime.min.time())),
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

    if completed_invoice_ids:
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
        _audit_event(request, organization, "ledger_adjustment_created", "LedgerEntry", entry.pk, original.reference,
                     before={"original_debit": float(original.debit), "original_credit": float(original.credit)},
                     after={"adjustment_debit": float(debit), "adjustment_credit": float(credit), "direction": direction}, reason=reason)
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
@ensure_csrf_cookie
def inventory(request):
    organization = _inventory_org(request)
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
