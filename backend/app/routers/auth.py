import asyncio
import logging
import re
from typing import Optional
from urllib.parse import urlencode
from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import func
from sqlalchemy.orm import Session
import jwt
from jwt import PyJWKClient
import secrets
import time
from app.database import get_db
from app.models import User, Subscription, SubscriptionTier, SubscriptionStatus
from app.schemas import (
    GoogleAuthRequest,
    GoogleRedirectExchange,
    TokenResponse,
    UserOut,
    MobileHandoffOut,
    MobileHandoffExchange,
)
from app.services.auth import (
    attach_session_cookie,
    clear_session_cookie,
    get_current_user,
    is_allowed_during_maintenance,
    issue_session,
    revoke_token_session,
    security,
)
from app.services.demo import get_or_create_demo_user, is_demo_email, reset_demo_pets
from app.config import get_settings, is_deployed_environment

router = APIRouter(prefix="/auth", tags=["Auth"])
settings = get_settings()
logger = logging.getLogger(__name__)

# Short-lived one-time codes for Expo Go (no deep-link JWT URLs).
_MOBILE_HANDOFFS: dict[str, dict] = {}
# Browser redirect login: Google posts here, then the SPA exchanges the code.
_GOOGLE_REDIRECTS: dict[str, dict] = {}
_DEMO_LAST_HIT: dict[str, float] = {}
_HANDOFF_TTL_SEC = 180
_GOOGLE_STATE_RE = re.compile(r"^[A-Za-z0-9_-]{8,128}$")
_DEMO_COOLDOWN_SEC = 4
_GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs"
_GOOGLE_ISSUERS = ["accounts.google.com", "https://accounts.google.com"]
_google_jwks = PyJWKClient(_GOOGLE_CERTS_URL, cache_keys=True)


def _purge_handoffs(now: float | None = None) -> None:
    ts = now if now is not None else time.time()
    expired = [k for k, v in _MOBILE_HANDOFFS.items() if v["exp"] <= ts]
    for k in expired:
        _MOBILE_HANDOFFS.pop(k, None)


def _purge_google_redirects(now: float | None = None) -> None:
    ts = now if now is not None else time.time()
    expired = [k for k, v in _GOOGLE_REDIRECTS.items() if v["exp"] <= ts]
    for k in expired:
        _GOOGLE_REDIRECTS.pop(k, None)


def _frontend_origin() -> str:
    raw = (settings.frontend_url or "").strip().rstrip("/")
    if raw.startswith("https://") or raw.startswith("http://localhost") or raw.startswith("http://127.0.0.1"):
        return raw
    return "http://localhost:5173"


def _safe_google_state(value: str | None) -> str:
    text = (value or "").strip()
    return text if _GOOGLE_STATE_RE.fullmatch(text) else ""


def _signin_redirect(path: str, params: dict[str, str]) -> RedirectResponse:
    query = urlencode({k: v for k, v in params.items() if v})
    url = f"{_frontend_origin()}{path}"
    if query:
        url = f"{url}?{query}"
    return RedirectResponse(url, status_code=status.HTTP_303_SEE_OTHER)


def _login_google_user(db: Session, google_user: dict) -> tuple[User, str, int]:
    if not is_allowed_during_maintenance(google_user.get("email")):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Profipaws is under development. Access is temporarily limited.",
        )

    # Never let Google (or local dev:) hijack the shared demo sandbox identity
    if is_demo_email(google_user.get("email")):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Usa el botón Probar demo en la web para entrar a la cuenta de prueba.",
        )

    sub = str(google_user["sub"])
    email = str(google_user["email"]).strip().lower()
    user = db.query(User).filter(User.google_id == sub).first()
    if user is None:
        user = db.query(User).filter(func.lower(User.email) == email).first()
        if user is not None and user.google_id and user.google_id != sub:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="This email is already linked to another Google account",
            )

    if not user:
        user = User(
            email=email,
            full_name=google_user.get("name"),
            google_id=sub,
            avatar_url=google_user.get("picture"),
        )
        db.add(user)
        db.flush()
        db.add(
            Subscription(
                user_id=user.id,
                tier=SubscriptionTier.FREE,
                status=SubscriptionStatus.ACTIVE,
            )
        )
    elif not user.google_id:
        user.google_id = sub

    user.full_name = google_user.get("name") or user.full_name
    user.avatar_url = google_user.get("picture") or user.avatar_url
    token, max_age = issue_session(db, user)
    db.commit()
    db.refresh(user)
    return user, token, max_age


@router.post("/google", response_model=TokenResponse)
async def google_login(payload: GoogleAuthRequest, response: Response, db: Session = Depends(get_db)):
    """
    Exchange a Google ID token for a Profipaws JWT.
    In production, validate against Google's tokeninfo / certs endpoint.
    """
    google_user = await _verify_google_token(payload.id_token)
    user, token, max_age = _login_google_user(db, google_user)
    attach_session_cookie(response, token, max_age)
    return TokenResponse(access_token=token, user=UserOut.model_validate(user))


@router.post("/google/redirect")
async def google_login_redirect(request: Request, db: Session = Depends(get_db)):
    """
    Google Identity Services redirect target.
    Google form-posts `credential` here; the browser then returns to the frontend
    with a one-time code. The JWT itself is not placed in the URL.
    """
    form = await request.form()
    credential = str(form.get("credential") or "")
    state = _safe_google_state(str(form.get("state") or ""))
    if not credential:
        return _signin_redirect("/acceso", {"error": "signin"})

    try:
        google_user = await _verify_google_token(credential)
        user, token, max_age = _login_google_user(db, google_user)
    except HTTPException:
        return _signin_redirect("/acceso", {"error": "signin"})
    except Exception:
        logger.exception("Google redirect login failed")
        return _signin_redirect("/acceso", {"error": "signin"})

    _purge_google_redirects()
    code = secrets.token_urlsafe(24)
    _GOOGLE_REDIRECTS[code] = {
        "access_token": token,
        "user_id": user.id,
        "exp": time.time() + _HANDOFF_TTL_SEC,
    }
    redirect = _signin_redirect("/acceso/listo", {"code": code, "state": state})
    attach_session_cookie(redirect, token, max_age)
    return redirect


@router.post("/google/redirect/exchange", response_model=TokenResponse)
def exchange_google_redirect(payload: GoogleRedirectExchange, db: Session = Depends(get_db)):
    _purge_google_redirects()
    entry = _GOOGLE_REDIRECTS.pop(payload.code, None)
    if not entry:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Código inválido o expirado. Vuelve a iniciar sesión.",
        )
    user = db.query(User).filter(User.id == entry["user_id"]).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return TokenResponse(access_token=entry["access_token"], user=UserOut.model_validate(user))


@router.post("/demo", response_model=TokenResponse)
def demo_login(request: Request, response: Response, db: Session = Depends(get_db)):
    """
    One-click Free sandbox for portfolio visitors.
    Resets sample pets on each entry; JWT lasts ~60 minutes.
    """
    if not settings.demo_login_enabled or is_deployed_environment():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Demo unavailable")

    if settings.maintenance_mode and not is_allowed_during_maintenance(settings.demo_user_email):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Profipaws is under development. Access is temporarily limited.",
        )

    client = request.client.host if request.client else "unknown"
    now = time.time()
    last = _DEMO_LAST_HIT.get(client, 0)
    if now - last < _DEMO_COOLDOWN_SEC:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Espera un momento y vuelve a intentar la demo.",
        )
    _DEMO_LAST_HIT[client] = now

    user = get_or_create_demo_user(db)
    reset_demo_pets(db, user)
    token, max_age = issue_session(db, user, expires_minutes=settings.demo_jwt_expire_minutes)
    db.commit()
    db.refresh(user)
    attach_session_cookie(response, token, max_age)
    return TokenResponse(access_token=token, user=UserOut.model_validate(user))


@router.get("/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)):
    return current_user


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    response: Response,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    profipaws_session: Optional[str] = Cookie(default=None),
    db: Session = Depends(get_db),
):
    token = credentials.credentials if credentials and credentials.credentials else profipaws_session
    revoke_token_session(db, token)
    clear_session_cookie(response)


@router.delete("/me", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(
    response: Response,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if is_demo_email(current_user.email):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Demo account cannot be deleted")
    db.delete(current_user)
    db.commit()
    clear_session_cookie(response)


@router.post("/mobile-handoff", response_model=MobileHandoffOut)
def create_mobile_handoff(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """One-time code for the phone. The JWT itself is not copied to the clipboard."""
    token, _max_age = issue_session(db, current_user)
    db.commit()
    _purge_handoffs()
    code = secrets.token_urlsafe(12)
    _MOBILE_HANDOFFS[code] = {
        "access_token": token,
        "user_id": current_user.id,
        "exp": time.time() + _HANDOFF_TTL_SEC,
    }
    return MobileHandoffOut(code=code)


@router.post("/mobile-handoff/exchange", response_model=TokenResponse)
def exchange_mobile_handoff(payload: MobileHandoffExchange, db: Session = Depends(get_db)):
    _purge_handoffs()
    entry = _MOBILE_HANDOFFS.pop(payload.code, None)
    if not entry:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Código inválido o expirado. Vuelve a iniciar sesión.",
        )
    user = db.query(User).filter(User.id == entry["user_id"]).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return TokenResponse(access_token=entry["access_token"], user=UserOut.model_validate(user))


def _email_is_verified(value) -> bool:
    return value is True or str(value).lower() == "true"


def _decode_google_id_token(id_token: str) -> dict:
    signing_key = _google_jwks.get_signing_key_from_jwt(id_token)
    return jwt.decode(
        id_token,
        signing_key.key,
        algorithms=["RS256"],
        audience=settings.google_client_id,
        issuer=_GOOGLE_ISSUERS,
    )


async def _verify_google_token(id_token: str) -> dict:
    """Validate a Google ID token against Google's certificates."""
    if not settings.google_client_id:
        if settings.app_env == "production":
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Google sign-in is not configured",
            )
        if (
            settings.allow_dev_google_login
            and settings.app_env == "development"
            and id_token.startswith("dev:")
        ):
            email = id_token.split(":", 1)[1].strip().lower()
            if not email or "@" not in email:
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Google token")
            return {
                "sub": f"dev-{email}",
                "email": email,
                "email_verified": True,
                "name": email.split("@")[0].title(),
                "picture": None,
            }
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google sign-in is not configured",
        )

    try:
        data = await asyncio.to_thread(_decode_google_id_token, id_token)
    except Exception as exc:
        logger.warning("Google token verify failed: %s: %s", type(exc).__name__, exc)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Google token") from None

    if not _email_is_verified(data.get("email_verified")):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Google email is not verified")
    email = str(data.get("email") or "").strip().lower()
    sub = data.get("sub")
    if not email or not sub or "@" not in email:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Google token")
    data["email"] = email
    data["sub"] = str(sub)
    return data
