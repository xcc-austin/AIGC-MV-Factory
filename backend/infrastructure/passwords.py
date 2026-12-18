from __future__ import annotations

import secrets

from pwdlib import PasswordHash

from config.settings import settings


_password_hash = PasswordHash.recommended()
_admin_password_hash = _password_hash.hash(settings.ADMIN_PASSWORD or secrets.token_urlsafe(32))


def verify_admin_password(username: str, password: str) -> bool:
    return (
        secrets.compare_digest(username, settings.ADMIN_USERNAME)
        and bool(settings.ADMIN_PASSWORD)
        and _password_hash.verify(password, _admin_password_hash)
    )
