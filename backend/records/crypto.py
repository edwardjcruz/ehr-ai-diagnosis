"""Encrypts tokens before they reach the database."""

from cryptography.fernet import Fernet, MultiFernet
from django.conf import settings


def _fernet():
    # The first key encrypts. Older keys still decrypt, so keys can be replaced.
    return MultiFernet([Fernet(key) for key in settings.TOKEN_ENCRYPTION_KEYS])


def encrypt(text):
    return _fernet().encrypt(text.encode()).decode() if text else ""


def decrypt(token):
    return _fernet().decrypt(token.encode()).decode() if token else ""
