"""Create or reuse the RamzyBalance monthly plans and store their codes locally."""

import json
import urllib.error
import urllib.request
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = "Create/reuse Basic and Pro monthly NGN plans in Paystack and save plan codes to .env."

    PLANS = (
        ("PAYSTACK_BASIC_PLAN_CODE", "RamzyBalance Basic", 700000),
        ("PAYSTACK_PRO_PLAN_CODE", "RamzyBalance Pro", 1500000),
    )

    def paystack(self, path, payload=None):
        if not settings.PAYSTACK_SECRET_KEY:
            raise CommandError("Set PAYSTACK_SECRET_KEY in .env before creating plans.")
        body = json.dumps(payload).encode() if payload is not None else None
        request = urllib.request.Request(
            "https://api.paystack.co" + path,
            data=body,
            method="POST" if payload is not None else "GET",
            headers={"Authorization": f"Bearer {settings.PAYSTACK_SECRET_KEY}", "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=25) as response:
                data = json.loads(response.read().decode())
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            raise CommandError("Paystack request failed; check the secret key and network, then retry.") from exc
        if not data.get("status"):
            raise CommandError("Paystack rejected the plan request. Check account status and currency support.")
        return data.get("data", {})

    def handle(self, *args, **options):
        result = self.paystack("/plan?perPage=100&page=1")
        plans = result.get("data", []) if isinstance(result, dict) else result
        env_values = {}
        for key, name, amount in self.PLANS:
            found = next((plan for plan in plans if plan.get("name") == name
                          and plan.get("interval") == "monthly" and int(plan.get("amount", 0)) == amount
                          and plan.get("currency", "NGN") == "NGN"), None)
            if not found:
                found = self.paystack("/plan", {"name": name, "interval": "monthly", "amount": amount, "currency": "NGN"})
            code = found.get("plan_code")
            if not code:
                raise CommandError(f"Paystack did not return a plan code for {name}.")
            env_values[key] = code
            self.stdout.write(f"{name}: created or reused")

        env_path = Path(settings.BASE_DIR) / ".env"
        lines = env_path.read_text(encoding="utf-8").splitlines() if env_path.exists() else []
        for key, value in env_values.items():
            prefix = key + "="
            for index, line in enumerate(lines):
                if line.strip().startswith(prefix):
                    lines[index] = prefix + value
                    break
            else:
                lines.append(prefix + value)
        env_path.write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8")
        self.stdout.write(self.style.SUCCESS("Monthly Paystack plan codes saved in the ignored local .env file."))
