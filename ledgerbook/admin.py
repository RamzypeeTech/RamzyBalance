from django.contrib import admin

from .models import Organization


@admin.register(Organization)
class OrganizationAdmin(admin.ModelAdmin):
    list_display = ("name", "owner", "email", "phone", "onboarding_complete", "created_at")
    list_filter = ("onboarding_complete", "country", "currency")
    search_fields = ("name", "email", "phone", "owner__username", "owner__email")
    readonly_fields = ("created_at", "updated_at")
