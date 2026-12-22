import base64
import hashlib
import os
from decimal import Decimal
from pathlib import Path

import dj_database_url
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIST = Path(os.environ.get("FRONTEND_DIST", BASE_DIR.parent / "frontend" / "dist"))

DEBUG = os.environ.get("DJANGO_DEBUG", "0") == "1"

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")
if not SECRET_KEY:
    if not DEBUG:
        raise ImproperlyConfigured("Set DJANGO_SECRET_KEY when DJANGO_DEBUG is off.")
    SECRET_KEY = "local-development-only-not-a-secret"

ALLOWED_HOSTS = [
    host.strip()
    for host in os.environ.get("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
    if host.strip()
]

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.staticfiles",
    "rest_framework",
    "records",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

DATABASES = {
    "default": dj_database_url.config(
        default="postgres://havenchart:havenchart@localhost:5432/havenchart",
        conn_max_age=60,
    )
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STATICFILES_DIRS = [FRONTEND_DIST] if FRONTEND_DIST.exists() else []

SESSION_COOKIE_AGE = 60 * 60 * 24
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"

if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = True
    # Platform health checks call the container directly over HTTP.
    SECURE_REDIRECT_EXEMPT = [r"^api/health/$"]
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True

# Shared by every worker process, so that rate limits count all requests.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.db.DatabaseCache",
        "LOCATION": "cache",
        "OPTIONS": {"MAX_ENTRIES": 5000},
    }
}

REST_FRAMEWORK = {
    "DEFAULT_THROTTLE_RATES": {"connect": "30/hour", "ai": "20/hour"},
    # The number of proxies in front of the app, used to find the visitor's address.
    "NUM_PROXIES": int(os.environ.get("NUM_PROXIES", "0")),
    # There are no user accounts, so nothing authenticates by default.
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "UNAUTHENTICATED_USER": None,
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
}

# Where visitors reach the app. SMART providers send them back to this address.
PUBLIC_URL = os.environ.get("PUBLIC_URL", "http://localhost:8000").rstrip("/")

# Comma-separated Fernet keys. The first one encrypts, and all of them decrypt.
# Fernet needs URL-safe base64, but hosts such as Render generate standard base64.
TOKEN_ENCRYPTION_KEYS = [
    key.strip().replace("+", "-").replace("/", "_")
    for key in os.environ.get("TOKEN_ENCRYPTION_KEYS", "").split(",")
    if key.strip()
]
if not TOKEN_ENCRYPTION_KEYS:
    if not DEBUG:
        raise ImproperlyConfigured("Set TOKEN_ENCRYPTION_KEYS when DJANGO_DEBUG is off.")
    TOKEN_ENCRYPTION_KEYS = [
        base64.urlsafe_b64encode(hashlib.sha256(SECRET_KEY.encode()).digest()).decode()
    ]

# Sandboxes only. Epic and Oracle Health become available when their settings are filled in.
SMART_PROVIDERS = {
    "smart-health-it": {
        "name": "SMART Health IT",
        "description": "Public sandbox with synthetic patients",
        # The middle part holds the launcher's options as base64 JSON: a patient standalone
        # launch (3) for a public client (0) that must use PKCE (2). Without it, the launcher
        # refuses the launch. https://launch.smarthealthit.org shows the same URL.
        "base_url": (
            "https://launch.smarthealthit.org/v/r4/sim/"
            "WzMsIiIsIiIsIkFVVE8iLDAsMCwwLCIiLCIiLCIiLCIiLCIiLCIiLCIiLDAsMl0/fhir"
        ),
        # This sandbox accepts any client id.
        "client_id": "havenchart-demo",
    },
    "epic": {
        "name": "Epic",
        "description": "Epic on FHIR sandbox",
        "base_url": os.environ.get("EPIC_SANDBOX_URL", "").rstrip("/"),
        "client_id": os.environ.get("EPIC_SANDBOX_CLIENT_ID", ""),
        "client_secret": os.environ.get("EPIC_SANDBOX_CLIENT_SECRET", ""),
    },
    "oracle-health": {
        "name": "Oracle Health",
        "description": "Oracle Health developer sandbox",
        "base_url": os.environ.get("ORACLE_HEALTH_SANDBOX_URL", "").rstrip("/"),
        "client_id": os.environ.get("ORACLE_HEALTH_SANDBOX_CLIENT_ID", ""),
        "client_secret": os.environ.get("ORACLE_HEALTH_SANDBOX_CLIENT_SECRET", ""),
    },
}

# The AI features stay off until a key is set.
AI_ENABLED = bool(os.environ.get("ANTHROPIC_API_KEY"))
AI_MODEL = os.environ.get("AI_MODEL", "claude-opus-5-6")
AI_MONTHLY_BUDGET_USD = Decimal(os.environ.get("AI_MONTHLY_BUDGET_USD", "20"))
