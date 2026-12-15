"""Registration, activation, login, sessions, relay (flariane's wa.me model; reuses regisse_kit)."""

import re
import secrets
import uuid
from datetime import datetime, timedelta

import pyotp
from anyio import to_thread
from regisse_kit import codes as kit_codes
from regisse_kit import passwords as kit_passwords
from regisse_kit import phone as kit_phone
from regisse_kit.crypto import hash_password, needs_rehash, random_token, token_hash, verify_password
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import messages, tokens
from app.audit import audit
from app.config import get_settings
from app.services import product_hooks
from regisse_kit.observability import security_event
from app.keys import cipher, hasher  # versioned key rings, see regisse_kit.keyring
from app.errors import BadRequest, Conflict, Forbidden, NotFound, ServiceUnavailable, TooManyRequests, Unauthorized
from app.models import CodeChallenge, LegacyIdentity, Membership, PhoneChange, RefreshToken, RelayRequest, User
from app.ratelimit import item, limiter
from app.tokens import utcnow

# A hash to check against when the phone is unknown, so response time does not reveal which numbers have accounts.
_DUMMY_HASH = hash_password("dummy-password-for-timing")
PRIVILEGED_ROLES = {"super_admin", "admin", "operator", "viewer", "pickup", "agent", "platform_admin", "support"}
CONSENT_VERSION = "2026-11"


def ip_limit(spec: str, scope: str, ip: str | None) -> None:
    """Loose per-IP limit (carriers share IPs, so it stops one machine hammering many accounts, not a single account)."""
    if not limiter().hit(item(spec), f"{scope}-ip:{ip}"):
        raise TooManyRequests("rate_limited")


_NAME_STRIP = re.compile(r"[\x00-\x1f\x7f*_`~<>\\]")


def clean_name(raw: str | None) -> str | None:
    """Display names end up inside WhatsApp messages an admin sends: no control characters, no formatting characters."""
    name = _NAME_STRIP.sub("", raw or "").strip()[:80]
    return name or None


_COMMON_PASSWORDS = {"password", "password1", "password123", "motdepasse", "motdepasse1", "azerty123", "azertyuiop", "qwertyuiop", "qwerty123",
                     "12345678", "123456789", "1234567890", "abcd1234", "iloveyou", "letmein1", "welcome1", "flariane", "fidelia1", "00000000", "11111111"}


def normalize_phone(raw: str) -> str:
    try:
        return kit_phone.normalize_ci_phone(raw, allow_test_numbers=get_settings().test_numbers_ok)
    except kit_phone.InvalidPhone:
        raise BadRequest("invalid_phone", "Numéro ivoirien à 10 chiffres attendu") from None


def check_password(password: str, phone: str | None = None) -> None:
    try:
        kit_passwords.check_password_strength(password)
    except kit_passwords.WeakPassword as exc:
        raise BadRequest("weak_password", str(exc)) from None
    if password.lower() in _COMMON_PASSWORDS:
        raise BadRequest("weak_password", "Mot de passe trop courant")
    if phone and re.sub(r"\D", "", password) in (re.sub(r"\D", "", phone), re.sub(r"\D", "", phone)[-10:]):
        raise BadRequest("weak_password", "Ne pas utiliser ton numéro de téléphone")


_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,200}\.[^@\s.]{2,}$")


def normalize_email(raw: str) -> str:
    e = (raw or "").strip().lower()
    if not _EMAIL.match(e) or len(e) > 254:
        raise BadRequest("invalid_email")
    return e


async def user_by_email(db: AsyncSession, email: str, *, lock: bool = False) -> User | None:
    q = select(User).where(User.email_hash.in_(hasher().hash_all(email, "email")))
    return await db.scalar(q.with_for_update() if lock else q)


async def user_by_phone(db: AsyncSession, e164: str, *, lock: bool = False) -> User | None:
    q = select(User).where(User.phone_hash.in_(hasher().phone_all(e164)))
    return await db.scalar(q.with_for_update() if lock else q)


def user_phone(user: User) -> str | None:
    return cipher().decrypt(user.phone_enc) if user.phone_enc else None


def product_config(product: str) -> dict:
    cfg = get_settings().products.get(product)
    if cfg is None:
        raise BadRequest("unknown_product")
    return cfg


def admin_roles(product: str) -> set[str]:
    """Roles that run a product's relay and reviews (default: super_admin and admin)."""
    return set(get_settings().products.get(product, {}).get("admin_roles", ["super_admin", "admin"]))


def top_admin_roles(product: str) -> set[str]:
    """Among those, the roles that may also act on the product's own staff (default: super_admin)."""
    return set(get_settings().products.get(product, {}).get("top_admin_roles", ["super_admin"]))


def is_privileged(user: User) -> bool:
    return any(m.role in PRIVILEGED_ROLES for m in user.memberships)


def kit_phone_value(user: User) -> str | None:
    return user_phone(user)


# --- registration and activation ----------------------------------------------------------------


async def register(db: AsyncSession, *, raw_phone: str, password: str, display_name: str | None, product: str, consent: bool, ip: str | None) -> User:
    cfg = product_config(product)
    reg = cfg.get("self_register")
    if not reg:
        raise Forbidden("registration_closed")
    if not consent:
        raise BadRequest("consent_required")
    s = get_settings()
    if not limiter().hit(item(f"{s.register_per_ip_hour}/hour"), f"register-ip:{ip}"):
        raise TooManyRequests("rate_limited")
    phone = normalize_phone(raw_phone)
    check_password(password, phone)
    if await user_by_phone(db, phone) is not None:
        raise Conflict("phone_taken")
    pw_hash = await to_thread.run_sync(hash_password, password)  # argon2 is CPU-bound
    user = User(phone_enc=cipher().encrypt(phone), phone_hash=hasher().phone(phone), display_name=clean_name(display_name),
                password_hash=pw_hash, status="pending_activation", consent_at=utcnow(), consent_version=CONSENT_VERSION)
    user.memberships = [Membership(product=product, role=reg["role"])]
    db.add(user)
    try:
        await db.flush()
    except IntegrityError:  # two sign-ups with the same number at once: the unique index decides, the loser gets a clean answer
        await db.rollback()
        raise Conflict("phone_taken") from None
    db.add(RelayRequest(user_id=user.id, product=product, purpose="activation"))
    await audit(db, actor_type="user", actor_id=user.id, action="user.registered", entity="user", entity_id=user.id, ip=ip, detail={"product": product})
    return user


async def activate(db: AsyncSession, *, raw_phone: str, code: str, password: str | None = None) -> User:
    user = await user_by_phone(db, normalize_phone(raw_phone))
    if user is None or user.status == "rejected":
        raise BadRequest("wrong_activation_code")
    if user.status != "pending_activation":
        # Active, disabled: answer exactly like an unknown number, so this endpoint cannot be used to learn who has an account.
        raise BadRequest("wrong_activation_code")
    ch = await db.scalar(select(CodeChallenge).where(CodeChallenge.user_id == user.id, CodeChallenge.purpose == "activation").with_for_update())
    now = utcnow()
    kit_ch = kit_codes.CodeChallenge(code_hash=ch.code_hash, expires_at=ch.expires_at, attempts=ch.attempts) if ch else None
    try:
        kit_codes.check(hasher(), kit_ch, str(user.id), "activation", code, now)
    except kit_codes.WrongCode:
        ch.attempts = kit_ch.attempts  # type: ignore[union-attr]
        await db.commit()  # the failed guess counts even though the request fails
        raise BadRequest("wrong_activation_code") from None
    except kit_codes.TooManyAttempts:
        raise TooManyRequests("activation_locked") from None
    except kit_codes.NoActiveCode:
        raise BadRequest("no_activation_code") from None
    if user.password_hash is None:
        # An account enrolled by the team (a retailer's staff, like fidelia's merchants) has no password yet: the code proves the phone, and
        # the person chooses hers here. Checked BEFORE the code is spent, so a weak password does not burn it.
        if not password:
            raise BadRequest("password_required")
        check_password(password, kit_phone_value(user))
        user.password_hash = await to_thread.run_sync(hash_password, password)
    user.status, user.phone_verified_at = "active", now
    await db.delete(ch)
    await db.execute(update(RelayRequest).where(RelayRequest.user_id == user.id, RelayRequest.purpose == "activation", RelayRequest.status.in_(["open", "sent"])).values(status="done"))
    await audit(db, actor_type="user", actor_id=user.id, action="user.activated", entity="user", entity_id=user.id)
    return user


# --- relay (admin sends a WhatsApp message via wa.me) --------------------------------------------


async def relay_send(db: AsyncSession, req: RelayRequest, admin_id: uuid.UUID, ip: str | None) -> str:
    """Issues what the user needs (activation code or temporary password) and returns the wa.me link. The secret exists
    only inside that link, returned once to the admin's device; only a hash is stored."""
    user = await db.get(User, req.user_id)
    if user is None or user.phone_enc is None:
        raise NotFound("user_not_found")
    if req.status not in ("open", "sent"):
        raise Conflict("request_closed")
    if is_privileged(user):
        raise Forbidden("relay_not_allowed_for_privileged")
    s = get_settings()
    now = utcnow()
    phone = user_phone(user)
    assert phone is not None
    if req.purpose == "activation":
        if user.status != "pending_activation":
            raise Conflict("already_active")
        kit_ch, code = kit_codes.issue(hasher(), str(user.id), "activation", now, timedelta(hours=s.activation_code_hours))
        await db.execute(delete(CodeChallenge).where(CodeChallenge.user_id == user.id, CodeChallenge.purpose == "activation"))
        db.add(CodeChallenge(user_id=user.id, purpose="activation", code_hash=kit_ch.code_hash, expires_at=kit_ch.expires_at))
        text = messages.activation(req.product, user.display_name, code)
        req.status = "sent"
    elif req.purpose == "password_reset":
        if user.status != "active":
            raise Conflict("not_active")
        temp = "".join(secrets.choice("abcdefghjkmnpqrstuvwxyz23456789") for _ in range(10))
        user.password_hash = await to_thread.run_sync(hash_password, temp)
        user.must_change_password, user.temp_password_expires_at = True, now + timedelta(hours=s.temp_password_hours)
        await claim_credentials(db, user.id)
        await revoke_all_sessions(db, user.id)
        text = messages.temp_password(req.product, user.display_name, temp)
        req.status = "done"
    elif req.purpose == "phone_change":
        pc = await db.scalar(select(PhoneChange).where(PhoneChange.user_id == user.id, PhoneChange.status == "requested"))
        if pc is None or user.status != "active":
            raise Conflict("request_closed")
        new_phone = cipher().decrypt(pc.new_phone_enc)
        if await user_by_phone(db, new_phone) is not None:
            raise Conflict("phone_taken")
        kit_ch, code = kit_codes.issue(hasher(), str(user.id), "phone_change", now, timedelta(hours=s.activation_code_hours))
        await db.execute(delete(CodeChallenge).where(CodeChallenge.user_id == user.id, CodeChallenge.purpose == "phone_change"))
        db.add(CodeChallenge(user_id=user.id, purpose="phone_change", code_hash=kit_ch.code_hash, expires_at=kit_ch.expires_at))
        text = messages.phone_change(req.product, user.display_name, code)
        req.status = "sent"
        phone = new_phone  # the code goes to the NEW number: that is what proves it is hers
    elif req.purpose in ("phone_change_alert", "phone_changed_notice"):
        pc = await db.get(PhoneChange, req.ref_id) if req.ref_id else None
        if pc is None or pc.old_phone_enc is None:
            raise Conflict("request_closed")
        if req.purpose == "phone_change_alert" and pc.status not in ("requested", "scheduled"):
            raise Conflict("request_closed")  # the change was confirmed, cancelled or replaced: the warning is stale
        masked = kit_phone.mask_phone(cipher().decrypt(pc.new_phone_enc))
        phone = cipher().decrypt(pc.old_phone_enc)  # the warning goes to the number being left
        text = (messages.phone_change_alert if req.purpose == "phone_change_alert" else messages.phone_changed_notice)(req.product, user.display_name, masked)
        req.status = "done"
    else:
        raise BadRequest("unknown_purpose")
    req.handled_by, req.handled_at = admin_id, now
    await audit(db, actor_type="admin", actor_id=admin_id, action=f"relay.{req.purpose}.sent", entity="user", entity_id=user.id, ip=ip)
    return kit_phone.wa_link(phone, text)


async def relay_reject(db: AsyncSession, req: RelayRequest, admin_id: uuid.UUID, ip: str | None) -> None:
    """The number could not be verified (not on WhatsApp, wrong, no answer): release it so it can be re-registered."""
    user = await db.get(User, req.user_id)
    if user is None:
        raise NotFound("user_not_found")
    if req.purpose != "activation" or user.status != "pending_activation":
        raise Conflict("cannot_reject")
    user.phone_enc = user.phone_hash = None
    user.status = "rejected"
    req.status, req.handled_by, req.handled_at = "rejected", admin_id, utcnow()
    await audit(db, actor_type="admin", actor_id=admin_id, action="relay.activation.rejected", entity="user", entity_id=user.id, ip=ip)


async def request_phone_change(db: AsyncSession, p, new_raw_phone: str, current_password: str, ip: str | None) -> str:
    """She asks to move her account to another number: password required (a stolen access token or an unlocked phone is not enough);
    the code for the NEW number goes through the admin relay. Staff change theirs through a super admin. Returns the masked number."""
    s = get_settings()
    ip_limit(s.login_ip_limit, "login", ip)
    user = await db.scalar(select(User).where(User.id == p.user_id).with_for_update())
    if user is None or user.status != "active" or not user.password_hash:
        raise Unauthorized("invalid_token")
    if is_privileged(user):
        raise Forbidden("staff_cannot_change_phone")
    fail_key = f"login-fail:{user.id}"
    if not limiter().test(item(s.login_fail_limit), fail_key):
        raise TooManyRequests("login_locked")
    if not await to_thread.run_sync(verify_password, user.password_hash, current_password):
        limiter().hit(item(s.login_fail_limit), fail_key)
        raise Unauthorized("invalid_credentials")
    if not limiter().hit(item("5/day"), f"phone-change:{user.id}"):
        raise TooManyRequests("rate_limited")
    new_phone = normalize_phone(new_raw_phone)
    if new_phone == user_phone(user):
        raise BadRequest("same_phone")
    if await user_by_phone(db, new_phone) is not None:
        raise Conflict("phone_taken")  # she is signed in and proved her password: telling her costs nothing
    await db.execute(update(PhoneChange).where(PhoneChange.user_id == user.id, PhoneChange.status == "requested").values(status="replaced"))
    await db.execute(update(RelayRequest).where(RelayRequest.user_id == user.id, RelayRequest.purpose.in_(["phone_change", "phone_change_alert"]), RelayRequest.status.in_(["open", "sent"])).values(status="rejected"))
    await db.execute(delete(CodeChallenge).where(CodeChallenge.user_id == user.id, CodeChallenge.purpose == "phone_change"))
    pc = PhoneChange(user_id=user.id, product=p.product, new_phone_enc=cipher().encrypt(new_phone), new_phone_hash=hasher().phone(new_phone),
                     old_phone_enc=user.phone_enc)
    db.add(pc)
    await db.flush()
    db.add(RelayRequest(user_id=user.id, product=p.product, purpose="phone_change", ref_id=pc.id))
    # the OLD number is warned too: whoever holds the account, the person behind it may not be the one asking
    db.add(RelayRequest(user_id=user.id, product=p.product, purpose="phone_change_alert", ref_id=pc.id))
    await audit(db, actor_type="user", actor_id=user.id, action="user.phone_change_requested", entity="user", entity_id=user.id, ip=ip)
    return kit_phone.mask_phone(new_phone)


async def _apply_phone_change(db: AsyncSession, user: User, pc: PhoneChange, now: datetime, *, keep_sid: str | None, actor: tuple[str, uuid.UUID | None] = ("user", None), note: str | None = None, ip: str | None = None) -> str:
    """The change takes effect: products that key data by phone move it FIRST (a failure raises 503 with nothing changed here), then the
    number changes, sessions end (all but `keep_sid`), and a notice is queued for the OLD number. The caller holds the user row lock."""
    old_phone, new_phone = user_phone(user), cipher().decrypt(pc.new_phone_enc)
    if await user_by_phone(db, new_phone) is not None:
        raise Conflict("phone_taken")
    try:
        for product in sorted({m.product for m in user.memberships}):
            await product_hooks.phone_changed(product, old_phone or "", new_phone)
    except product_hooks.HookFailed:
        raise ServiceUnavailable("product_unavailable") from None
    user.phone_enc, user.phone_hash, user.phone_verified_at = pc.new_phone_enc, pc.new_phone_hash, now
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise Conflict("phone_taken") from None
    pc.status, pc.completed_at = "done", now
    await db.execute(delete(CodeChallenge).where(CodeChallenge.user_id == user.id, CodeChallenge.purpose == "phone_change"))
    await db.execute(update(RelayRequest).where(RelayRequest.user_id == user.id, RelayRequest.purpose == "phone_change", RelayRequest.status.in_(["open", "sent"])).values(status="done"))
    await db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None), RefreshToken.family != (keep_sid or "")).values(revoked_at=now))
    # the warning to the old number is stale now (the notice replaces it): close it so it leaves the queue
    await db.execute(update(RelayRequest).where(RelayRequest.ref_id == pc.id, RelayRequest.purpose == "phone_change_alert", RelayRequest.status.in_(["open", "sent"])).values(status="rejected"))
    db.add(RelayRequest(user_id=user.id, product=pc.product, purpose="phone_changed_notice", ref_id=pc.id))
    detail = {"note": note} if note else None
    await audit(db, actor_type=actor[0], actor_id=actor[1] or user.id, action="user.phone_changed", entity="user", entity_id=user.id, ip=ip, detail=detail)
    return kit_phone.mask_phone(new_phone)


async def confirm_phone_change(db: AsyncSession, p, code: str, ip: str | None) -> dict:
    """She typed the code the team sent to the new number. With a security delay (default 24 h, `phone_change_delay_hours`) the change is
    SCHEDULED: the old number keeps working, the old number was warned, and an admin can say "this wasn't me" or, after calling her, make
    it effective at once. With no delay it takes effect now, every OTHER session ends, and this one renews with the new number."""
    s = get_settings()
    ip_limit(s.activate_ip_limit, "activate", ip)
    user = await db.scalar(select(User).where(User.id == p.user_id).with_for_update())
    pc = await db.scalar(select(PhoneChange).where(PhoneChange.user_id == user.id, PhoneChange.status == "requested")) if user else None
    if user is None or user.status != "active" or pc is None:
        raise BadRequest("wrong_activation_code")
    ch = await db.scalar(select(CodeChallenge).where(CodeChallenge.user_id == user.id, CodeChallenge.purpose == "phone_change").with_for_update())
    now = utcnow()
    kit_ch = kit_codes.CodeChallenge(code_hash=ch.code_hash, expires_at=ch.expires_at, attempts=ch.attempts) if ch else None
    try:
        kit_codes.check(hasher(), kit_ch, str(user.id), "phone_change", code, now)
    except kit_codes.WrongCode:
        ch.attempts = kit_ch.attempts  # type: ignore[union-attr]
        await db.commit()
        raise BadRequest("wrong_activation_code") from None
    except kit_codes.TooManyAttempts:
        raise TooManyRequests("activation_locked") from None
    except kit_codes.NoActiveCode:
        raise BadRequest("no_activation_code") from None
    new_phone = cipher().decrypt(pc.new_phone_enc)
    if await user_by_phone(db, new_phone) is not None:
        raise Conflict("phone_taken")
    if s.phone_change_delay_hours > 0:
        pc.status, pc.effective_at = "scheduled", now + timedelta(hours=s.phone_change_delay_hours)
        await db.delete(ch)
        await db.execute(update(RelayRequest).where(RelayRequest.user_id == user.id, RelayRequest.purpose == "phone_change", RelayRequest.status.in_(["open", "sent"])).values(status="done"))
        await audit(db, actor_type="user", actor_id=user.id, action="user.phone_change_scheduled", entity="user", entity_id=user.id, ip=ip)
        return {"status": "scheduled", "effective_at": pc.effective_at.isoformat() + "Z", "phone_masked": kit_phone.mask_phone(new_phone)}
    masked = await _apply_phone_change(db, user, pc, now, keep_sid=p.sid, ip=ip)
    return {"status": "done", "effective_at": None, "phone_masked": masked}


async def apply_due_phone_changes(db: AsyncSession, now: datetime | None = None, *, phone: str | None = None) -> dict:
    """Takes effect every scheduled change whose delay has passed (a cron job, `app.cli apply-phone-changes`), or only the one touching
    `phone` (called at sign-in, so nobody waits for the job). A product that cannot move its data keeps the change scheduled."""
    now = now or utcnow()
    q = select(PhoneChange).where(PhoneChange.status == "scheduled", PhoneChange.effective_at <= now)
    if phone is not None:
        phs = hasher().phone_all(phone)  # every key of the ring: stored hashes may still be under an older key
        q = q.join(User, User.id == PhoneChange.user_id).where(PhoneChange.new_phone_hash.in_(phs) | User.phone_hash.in_(phs))
    out = {"applied": 0, "waiting_for_product": 0, "failed": 0}
    for pc in (await db.scalars(q.order_by(PhoneChange.id))).all():
        user = await db.scalar(select(User).where(User.id == pc.user_id).with_for_update())
        if user is None or user.status != "active":
            continue  # frozen or erased meanwhile: an admin decides
        try:
            await _apply_phone_change(db, user, pc, now, keep_sid=None, actor=("system", None))
            out["applied"] += 1
        except ServiceUnavailable:
            out["waiting_for_product"] += 1
        except Conflict:
            pc.status, pc.completed_at = "failed", now  # the new number was taken meanwhile
            await audit(db, actor_type="system", action="user.phone_change_failed", entity="user", entity_id=user.id, detail={"reason": "phone_taken"})
            out["failed"] += 1
    return out


async def phone_change_activate_now(db: AsyncSession, pc_id: int, admin_id: uuid.UUID, note: str, ip: str | None) -> str:
    """An admin called the person on the number she was using and she confirmed: the scheduled change takes effect now, with a written
    note (who, what was checked). Every session ends; she signs in with the new number."""
    pc = await db.get(PhoneChange, pc_id)
    if pc is None:
        raise NotFound("phone_change_not_found")
    user = await db.scalar(select(User).where(User.id == pc.user_id).with_for_update())
    if user is None or user.status != "active":
        raise Conflict("nothing_to_activate")
    if pc.status != "scheduled":
        raise Conflict("nothing_to_activate")
    if len((note or "").strip()) < 10:
        raise BadRequest("note_required")
    return await _apply_phone_change(db, user, pc, utcnow(), keep_sid=None, actor=("admin", admin_id), note=note.strip()[:300], ip=ip)


async def phone_change_not_me(db: AsyncSession, pc_id: int, admin_id: uuid.UUID, ip: str | None) -> dict:
    """The person behind the old number says "this wasn't me" (an admin records it after her WhatsApp reply or a call). A pending request
    is cancelled; a confirmed change is put back (products move their data back first). Either way the account is frozen and every session
    ends: an admin calls the person and re-enables it. If a product cannot move its data back the freeze still holds and the answer is a 503
    to repeat."""
    pc = await db.get(PhoneChange, pc_id)
    if pc is None:
        raise NotFound("phone_change_not_found")
    user = await db.scalar(select(User).where(User.id == pc.user_id).with_for_update())
    if user is None:
        raise NotFound("user_not_found")
    if is_privileged(user):
        raise Forbidden("staff_cannot_change_phone")
    if pc.status not in ("requested", "scheduled", "done"):
        raise Conflict("nothing_to_cancel")
    result = "cancelled"
    revert_failed = None
    if pc.status in ("requested", "scheduled"):
        pc.status, pc.completed_at = "cancelled", utcnow()
        await db.execute(delete(CodeChallenge).where(CodeChallenge.user_id == user.id, CodeChallenge.purpose == "phone_change"))
        await db.execute(update(RelayRequest).where(RelayRequest.ref_id == pc.id, RelayRequest.purpose.in_(["phone_change", "phone_change_alert"]), RelayRequest.status.in_(["open", "sent"])).values(status="rejected"))
    else:
        current, back = user_phone(user), cipher().decrypt(pc.old_phone_enc)
        if await user_by_phone(db, back) is not None:
            raise Conflict("old_phone_taken")  # someone took the old number meanwhile: an admin sorts it out by hand
        try:
            for product in sorted({m.product for m in user.memberships}):
                await product_hooks.phone_changed(product, current or "", back)
        except product_hooks.HookFailed as e:
            revert_failed = e.product
        if revert_failed is None:
            user.phone_enc, user.phone_hash = pc.old_phone_enc, hasher().phone(back)
            pc.status, pc.completed_at = "reverted", utcnow()
            result = "reverted"
    user.status = "disabled"
    await revoke_all_sessions(db, user.id)
    await audit(db, actor_type="admin", actor_id=admin_id, action="user.phone_change_not_me", entity="user", entity_id=user.id, ip=ip, detail={"result": result if revert_failed is None else "revert_pending"})
    if revert_failed is not None:
        await db.commit()  # the freeze must hold even though the product could not move its data back yet
        raise ServiceUnavailable("product_unavailable")
    return {"result": result, "frozen": True}


async def request_password_reset(db: AsyncSession, *, raw_phone: str, product: str, ip: str | None) -> None:
    """Same answer for every number (no enumeration). Privileged accounts are never reset through the relay."""
    s = get_settings()
    phone = normalize_phone(raw_phone)
    ph = hasher().phone(phone)
    if not limiter().hit(item(s.reset_request_limit), f"reset-phone:{ph}") or not limiter().hit(item("30/hour"), f"reset-ip:{ip}"):
        raise TooManyRequests("reset_rate_limited")
    user = await user_by_phone(db, phone)
    if user is None or user.status != "active" or is_privileged(user) or not _roles_for(user, product):
        return  # unknown, blocked, staff, or not a user of that product: the same silent answer
    open_req = await db.scalar(select(RelayRequest).where(RelayRequest.user_id == user.id, RelayRequest.purpose == "password_reset", RelayRequest.status == "open"))
    if open_req is None:
        db.add(RelayRequest(user_id=user.id, product=product, purpose="password_reset"))
        await audit(db, actor_type="user", actor_id=user.id, action="user.password_reset_requested", entity="user", entity_id=user.id, ip=ip)


# --- login and sessions ------------------------------------------------------------------------


def _roles_for(user: User, product: str) -> list[str]:
    return [m.role for m in user.memberships if m.product == product]


def pick_role(user: User, product: str, app: str) -> tuple[str, list[str]]:
    cfg = product_config(product)
    allowed = cfg["apps"].get(app)
    if allowed is None:
        raise BadRequest("unknown_app")
    held = _roles_for(user, product)
    role = next((r for r in allowed if r in held), None)
    if role is None:
        raise Forbidden("no_access_to_app")
    return role, held


async def login(db: AsyncSession, *, raw_phone: str | None = None, raw_email: str | None = None, password: str, product: str, app: str, totp: str | None, ip: str | None) -> dict:
    s = get_settings()
    cfg = product_config(product)
    if bool(raw_phone) == bool(raw_email):
        raise BadRequest("phone_or_email")
    ip_limit(s.login_ip_limit, "login", ip)
    if raw_email:
        email = normalize_email(raw_email)
        key_id, user = hasher().hash(email, "email"), None
        fail_key = f"login-fail:{key_id}"
        if not limiter().test(item(s.login_fail_limit), fail_key):
            raise TooManyRequests("login_locked")
        user = await user_by_email(db, email, lock=True)  # locked: two parallel logins cannot both spend the same authenticator code
    else:
        phone = normalize_phone(raw_phone or "")
        await apply_due_phone_changes(db, phone=phone)  # a change whose delay passed takes effect now: no one waits for the job
        fail_key = f"login-fail:{hasher().phone(phone)}"
        if not limiter().test(item(s.login_fail_limit), fail_key):
            raise TooManyRequests("login_locked")
        user = await user_by_phone(db, phone, lock=True)
    ok = await to_thread.run_sync(verify_password, user.password_hash if user and user.password_hash else _DUMMY_HASH, password)
    if user is None or not user.password_hash or not ok:
        limiter().hit(item(s.login_fail_limit), fail_key)
        raise Unauthorized("invalid_credentials")
    if user.status == "pending_activation":
        raise Forbidden("not_activated")
    if user.status != "active":
        raise Forbidden("account_blocked")
    now = utcnow()
    if user.must_change_password and user.temp_password_expires_at and user.temp_password_expires_at < now:
        raise Unauthorized("temp_password_expired")  # said only once the password itself was right
    role, held = pick_role(user, product, app)
    amr = ["pwd"]
    if role in cfg.get("totp_roles", []) and not (user.totp_exempt and role not in ("super_admin", "admin")):
        if not user.totp_secret_enc:
            raise Forbidden("totp_not_set_up")
        code = (totp or "").strip()
        secret = cipher().decrypt(user.totp_secret_enc)
        step = int(now.timestamp()) // 30
        valid_step = next((st for st in (step - 1, step, step + 1) if pyotp.TOTP(secret).at(st * 30) == code), None) if code.isdigit() else None
        if valid_step is None or valid_step <= user.totp_last_step:  # a used code cannot be replayed
            limiter().hit(item(s.login_fail_limit), fail_key)
            raise Unauthorized("invalid_totp")
        user.totp_last_step = valid_step
        amr.append("totp")
    if await to_thread.run_sync(needs_rehash, user.password_hash):
        user.password_hash = await to_thread.run_sync(hash_password, password)
    user.last_login_at = now
    pair = await issue_pair(db, user, product, app, role, held, amr, now, new_family())
    security_event("auth", "login_ok")
    await audit(db, actor_type="user", actor_id=user.id, action="user.login", entity="user", entity_id=user.id, ip=ip, detail={"product": product, "app": app, "role": role})
    return pair


def new_family() -> str:
    return uuid.uuid4().hex


async def issue_pair(db: AsyncSession, user: User, product: str, app: str, role: str, held: list[str], amr: list[str], auth_time: datetime, family: str) -> dict:
    s = get_settings()
    refresh = random_token(32)
    now = utcnow()
    db.add(RefreshToken(user_id=user.id, token_hash=token_hash(refresh), family=family, product=product, app=app, role=role,
                        amr=",".join(amr), auth_time=auth_time, expires_at=now + timedelta(days=s.refresh_days)))
    phone = user_phone(user)
    ttl = timedelta(minutes=s.access_token_minutes)
    ns = product if app == "customer" else f"{product}.{app}"  # legacy ids of staff live in their own namespace (flariane.admin)
    lid = await db.scalar(select(LegacyIdentity.legacy_id).where(LegacyIdentity.product == ns, LegacyIdentity.user_id == user.id))
    access = await tokens.issue_access_token(
        db, sub=user.id, phone_key=kit_phone.phone_key(phone) if phone else "", product=product, app=app, role=role, roles=held, amr=amr,
        auth_time=auth_time, sid=family, must_change_password=user.must_change_password, ttl=ttl, legacy_id=lid,
    )
    return {"access_token": access, "refresh_token": refresh, "token_type": "bearer", "expires_in": int(ttl.total_seconds()), "role": role,
            "must_change_password": user.must_change_password, "user_id": str(user.id)}


async def refresh(db: AsyncSession, refresh_token: str) -> dict:
    now = utcnow()
    stored = await db.scalar(select(RefreshToken).where(RefreshToken.token_hash == token_hash(refresh_token)).with_for_update())  # locked: parallel use of one token
    if stored is None or stored.revoked_at is not None or stored.expires_at <= now:
        raise Unauthorized("session_expired")
    if stored.rotated_at is not None:
        # Already exchanged once: whoever holds it now copied it. End the whole session on every copy.
        await db.execute(update(RefreshToken).where(RefreshToken.family == stored.family, RefreshToken.revoked_at.is_(None)).values(revoked_at=now))
        await db.commit()
        security_event("auth", "refresh_reuse")
        raise Unauthorized("session_expired")
    user = await db.get(User, stored.user_id)
    held = _roles_for(user, stored.product) if user else []
    if user is None or user.status != "active" or stored.role not in held:
        stored.revoked_at = now
        await db.commit()
        raise Unauthorized("session_expired")
    stored.rotated_at = now
    return await issue_pair(db, user, stored.product, stored.app, stored.role, held, stored.amr.split(","), stored.auth_time, stored.family)


async def logout(db: AsyncSession, refresh_token: str) -> None:
    stored = await db.scalar(select(RefreshToken).where(RefreshToken.token_hash == token_hash(refresh_token)))
    if stored is not None:
        await db.execute(update(RefreshToken).where(RefreshToken.family == stored.family, RefreshToken.revoked_at.is_(None)).values(revoked_at=utcnow()))


async def claim_credentials(db: AsyncSession, user_id: uuid.UUID) -> None:
    """auth now holds the newest credentials of this user: a later `import --refresh` must not overwrite them."""
    await db.execute(update(LegacyIdentity).where(LegacyIdentity.user_id == user_id).values(credentials_authority="auth"))


async def revoke_all_sessions(db: AsyncSession, user_id: uuid.UUID) -> None:
    await db.execute(update(RefreshToken).where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None)).values(revoked_at=utcnow()))


async def change_password(db: AsyncSession, user_id: uuid.UUID, current: str, new: str, keep_sid: str | None) -> None:
    user = await db.get(User, user_id)
    if user is None or not user.password_hash or not await to_thread.run_sync(verify_password, user.password_hash, current):
        raise Unauthorized("invalid_credentials")
    check_password(new, user_phone(user))
    user.password_hash = await to_thread.run_sync(hash_password, new)
    user.must_change_password, user.temp_password_expires_at = False, None
    await claim_credentials(db, user.id)
    # end every other session; the current one keeps working until its access token expires
    await db.execute(update(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None), RefreshToken.family != (keep_sid or "")).values(revoked_at=utcnow()))
    await audit(db, actor_type="user", actor_id=user.id, action="user.password_changed", entity="user", entity_id=user.id)


async def session_active(db: AsyncSession, sid: str) -> bool:
    row = await db.scalar(select(RefreshToken).where(RefreshToken.family == sid, RefreshToken.revoked_at.is_(None)).limit(1))
    return row is not None


# --- staff accounts (created in person by a super admin; never through the relay) -------------------


def _temp_password(n: int = 12) -> str:
    return "".join(secrets.choice("abcdefghjkmnpqrstuvwxyz23456789") for _ in range(n))


async def create_staff(db: AsyncSession, *, raw_phone: str | None, raw_email: str | None = None, display_name: str, product: str, role: str, admin_id: uuid.UUID | None, ip: str | None, actor_type: str = "admin") -> dict:
    """Creates an ACTIVE staff account with a one-time temporary password (and an authenticator secret for roles that need one).
    Both are returned once to the super admin, who hands them over in person: they never travel by WhatsApp.
    A staff account has a phone, an email, or both (the login identifier)."""
    cfg = product_config(product)
    known = {r for roles in cfg["apps"].values() for r in roles}
    if role not in known or role not in PRIVILEGED_ROLES:
        raise BadRequest("not_a_staff_role")
    if not raw_phone and not raw_email:
        raise BadRequest("phone_or_email")
    phone = normalize_phone(raw_phone) if raw_phone else None
    email = normalize_email(raw_email) if raw_email else None
    if phone and await user_by_phone(db, phone) is not None:
        raise Conflict("phone_taken")
    if email and await user_by_email(db, email) is not None:
        raise Conflict("email_taken")
    now = utcnow()
    temp = _temp_password()
    secret = pyotp.random_base32() if role in cfg.get("totp_roles", []) else None
    user = User(phone_enc=cipher().encrypt(phone) if phone else None, phone_hash=hasher().phone(phone) if phone else None,
                email_enc=cipher().encrypt(email) if email else None, email_hash=hasher().hash(email, "email") if email else None,
                display_name=clean_name(display_name),
                password_hash=await to_thread.run_sync(hash_password, temp), status="active", must_change_password=True,
                temp_password_expires_at=now + timedelta(hours=72), totp_secret_enc=cipher().encrypt(secret) if secret else None)
    user.memberships = [Membership(product=product, role=role, created_by=admin_id)]
    db.add(user)
    await db.flush()
    await audit(db, actor_type=actor_type, actor_id=admin_id, action="staff.created", entity="user", entity_id=user.id, ip=ip, detail={"product": product, "role": role})
    return _staff_secrets(user, phone or email or "", temp, secret)


def _staff_secrets(user: User, ident: str, temp: str, secret: str | None) -> dict:
    out: dict = {"user_id": str(user.id), "temporary_password": temp, "temporary_password_valid_hours": 72, "totp": None}
    if secret:
        out["totp"] = {"secret": secret, "uri": pyotp.TOTP(secret).provisioning_uri(name=ident, issuer_name="regisse auth")}
    return out


async def reset_staff(db: AsyncSession, user_id: uuid.UUID, *, reset_totp: bool, admin_id: uuid.UUID | None, ip: str | None, actor_type: str = "admin") -> dict:
    user = await db.get(User, user_id)
    if user is None or (user.phone_enc is None and user.email_enc is None):
        raise NotFound("user_not_found")
    if admin_id == user.id:
        raise Conflict("cannot_reset_self")
    if not is_privileged(user):
        raise BadRequest("not_a_staff_account")
    now = utcnow()
    temp = _temp_password()
    user.password_hash = await to_thread.run_sync(hash_password, temp)
    user.must_change_password, user.temp_password_expires_at = True, now + timedelta(hours=72)
    secret = None
    if reset_totp:
        secret = pyotp.random_base32()
        user.totp_secret_enc, user.totp_last_step = cipher().encrypt(secret), 0
    await revoke_all_sessions(db, user.id)
    await audit(db, actor_type=actor_type, actor_id=admin_id, action="staff.reset", entity="user", entity_id=user.id, ip=ip, detail={"totp_reset": reset_totp})
    return _staff_secrets(user, user_phone(user) or (cipher().decrypt(user.email_enc) if user.email_enc else ""), temp, secret)


# --- staff of a product, managed by the product's own backend (service key) -----------------------------------------------------


def _service_roles(product: str) -> set[str]:
    return set(get_settings().products.get(product, {}).get("service_staff_roles", []))


async def service_create_staff(db: AsyncSession, product: str, *, raw_phone: str | None, raw_email: str | None, display_name: str, role: str, ip: str | None, allow_existing: bool = True) -> dict:
    """The product's backend enrols one of ITS staff (a role from `service_staff_roles`, never its admins; the product decides who may ask),
    the way fidelia enrols a merchant: a pending account with no password and an activation request in the product's relay queue. The
    team sends the WhatsApp code, the person types it with a password of her own (`/v1/activate`), then signs in with phone + password.
    A person who already has a customer account in this product keeps her password and just gains the role (`existing: true`)."""
    if role not in _service_roles(product):
        raise Forbidden("role_not_allowed")
    if not raw_phone:
        raise BadRequest("phone_required")
    phone = normalize_phone(raw_phone)
    existing = await user_by_phone(db, phone, lock=True)
    if existing is not None:
        # Someone the product took all access away from is switched off with nothing left (`service_remove_staff`): hiring her again brings her
        # back, with the password she already chose. A blocked account keeps its memberships, so it stays refused.
        rehire = allow_existing and existing.status == "disabled" and not existing.memberships
        if rehire:
            existing.status = "active" if existing.password_hash else "pending_activation"
            if existing.status == "pending_activation":
                db.add(RelayRequest(user_id=existing.id, product=product, purpose="activation"))
        mine = [m for m in existing.memberships if m.product == product]
        # Enrolled twice before she activated (a shop owner who is also hired as a cashier): the same pending account gains the role.
        usable = existing.status in ("active", "pending_activation") or rehire
        if not allow_existing or not usable or (not mine and not rehire) or any(m.role in PRIVILEGED_ROLES for m in existing.memberships):
            raise Conflict("phone_taken")
        if not any(m.role == role for m in mine):
            db.add(Membership(user_id=existing.id, product=product, role=role))
        await audit(db, actor_type="service", actor_id=None, action="staff.role_added", entity="user", entity_id=existing.id, ip=ip, detail={"product": product, "role": role})
        await db.flush()
        return {"user_id": str(existing.id), "existing": True, "activation": None}
    user = User(phone_enc=cipher().encrypt(phone), phone_hash=hasher().phone(phone), display_name=clean_name(display_name), password_hash=None,
                status="pending_activation")
    user.memberships = [Membership(product=product, role=role)]
    db.add(user)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise Conflict("phone_taken") from None
    db.add(RelayRequest(user_id=user.id, product=product, purpose="activation"))
    await audit(db, actor_type="service", actor_id=None, action="staff.enrolled", entity="user", entity_id=user.id, ip=ip, detail={"product": product, "role": role})
    return {"user_id": str(user.id), "existing": False, "activation": "relay"}


async def _service_staff_user(db: AsyncSession, product: str, user_id: uuid.UUID) -> User:
    user = await db.scalar(select(User).where(User.id == user_id).with_for_update())
    if user is None or not any(m.product == product and m.role in _service_roles(product) for m in user.memberships):
        raise NotFound("user_not_found")  # another product's person does not exist for this key
    return user


async def service_remove_staff(db: AsyncSession, product: str, user_id: uuid.UUID, ip: str | None, role: str | None = None) -> str:
    """Takes the product's staff role away (only `role` when given, else all of them) and ends her sessions; an account left with no access at
    all is switched off."""
    if role is not None and role not in _service_roles(product):
        raise BadRequest("role_not_allowed")
    user = await _service_staff_user(db, product, user_id)
    for m in [m for m in user.memberships if m.product == product and m.role in _service_roles(product) and role in (None, m.role)]:
        await db.delete(m)
    await db.flush()
    await db.refresh(user, ["memberships"])
    await revoke_all_sessions(db, user.id)
    left = bool(user.memberships)
    if not left:
        user.status = "disabled"
    await audit(db, actor_type="service", actor_id=None, action="staff.removed", entity="user", entity_id=user.id, ip=ip, detail={"product": product})
    return "role_removed" if left else "disabled"


async def erase_self(db: AsyncSession, user_id: uuid.UUID, current_password: str, ip: str | None, *, check_only: bool = False) -> None:
    """Account deletion by the user. The product has already removed or anonymised its own data. Staff accounts cannot erase
    themselves (a super admin does that); the password is required so a stolen access token alone cannot delete an account."""
    user = await db.get(User, user_id)
    if user is None or user.status != "active" or not user.password_hash:
        raise Unauthorized("invalid_credentials")
    if is_privileged(user):
        raise Forbidden("staff_cannot_self_delete")
    if not await to_thread.run_sync(verify_password, user.password_hash, current_password):
        raise Unauthorized("invalid_credentials")
    if check_only:
        return
    user.phone_enc = user.phone_hash = user.display_name = user.password_hash = user.totp_secret_enc = None
    user.status = "disabled"
    await revoke_all_sessions(db, user.id)
    await audit(db, actor_type="user", actor_id=user.id, action="user.erased", entity="user", entity_id=user.id, ip=ip)


async def erase_for_product(db: AsyncSession, product: str, e164: str | None, ip: str | None, *, user_id: uuid.UUID | None = None) -> str:
    """The product erased this person's data (customer deletion, or an admin acting on a deletion request): drop her access to THAT
    product; when no access to any product is left, erase the identity too. One user pool: a person who also holds a membership in
    another product keeps her account there. Staff are never erased this way. Idempotent: an unknown or already erased number is
    `unknown`. Returns `erased`, `membership_removed`, `unknown` or `staff_refused`. The caller commits."""
    if user_id is not None:  # a product that knows the auth user id (it keeps no phone number) erases by id
        user = await db.scalar(select(User).where(User.id == user_id).with_for_update())
    else:
        user = await user_by_phone(db, e164 or "", lock=True)
    if user is None or user.status == "disabled" and user.phone_enc is None and user.email_enc is None:
        return "unknown"
    if is_privileged(user):
        return "staff_refused"
    mine = [m for m in user.memberships if m.product == product]
    if not mine:
        return "unknown"
    for m in mine:
        await db.delete(m)
    await db.flush()
    await db.refresh(user, ["memberships"])
    await revoke_all_sessions(db, user.id)
    if user.memberships:
        await audit(db, actor_type="service", actor_id=None, action="user.product_erased", entity="user", entity_id=user.id, ip=ip, detail={"product": product})
        return "membership_removed"
    user.phone_enc = user.phone_hash = user.email_enc = user.email_hash = user.display_name = user.password_hash = user.totp_secret_enc = None
    user.status = "disabled"
    await audit(db, actor_type="service", actor_id=None, action="user.erased", entity="user", entity_id=user.id, ip=ip, detail={"product": product})
    return "erased"


async def step_up(db: AsyncSession, p, password: str, totp: str | None, ip: str | None) -> dict:
    """Fresh proof for the CURRENT session (same `sid`). Failures count like login failures (lockout, per-IP limit)."""
    s = get_settings()
    ip_limit(s.login_ip_limit, "login", ip)
    user = await db.scalar(select(User).where(User.id == p.user_id).with_for_update())
    if user is None or user.status != "active" or not user.password_hash:
        raise Unauthorized("invalid_token")
    fail_key = f"login-fail:{user.id}"
    if not limiter().test(item(s.login_fail_limit), fail_key):
        raise TooManyRequests("login_locked")
    if not await to_thread.run_sync(verify_password, user.password_hash, password):
        limiter().hit(item(s.login_fail_limit), fail_key)
        raise Unauthorized("invalid_credentials")
    cfg = product_config(p.product)
    now = utcnow()
    amr = ["pwd"]
    if p.role in cfg.get("totp_roles", []) and not (user.totp_exempt and p.role not in ("super_admin", "admin")):
        secret = cipher().decrypt(user.totp_secret_enc) if user.totp_secret_enc else None
        step = int(now.timestamp()) // 30
        code = (totp or "").strip()
        valid_step = next((st for st in (step - 1, step, step + 1) if secret and pyotp.TOTP(secret).at(st * 30) == code), None) if code.isdigit() else None
        if valid_step is None or valid_step <= user.totp_last_step:
            limiter().hit(item(s.login_fail_limit), fail_key)
            raise Unauthorized("invalid_totp")
        user.totp_last_step = valid_step
        amr.append("totp")
    row = await db.scalar(select(RefreshToken).where(RefreshToken.family == p.sid, RefreshToken.revoked_at.is_(None)).limit(1))
    if row is None:
        raise Unauthorized("session_expired")  # the session was ended: a step-up cannot revive it
    held = _roles_for(user, p.product)
    if p.role not in held:
        raise Forbidden("no_access_to_app")
    lid = await db.scalar(select(LegacyIdentity.legacy_id).where(LegacyIdentity.product == (p.product if row.app == "customer" else f"{p.product}.{row.app}"), LegacyIdentity.user_id == user.id))
    phone = user_phone(user)
    ttl = timedelta(minutes=s.access_token_minutes)
    access = await tokens.issue_access_token(
        db, sub=user.id, phone_key=kit_phone.phone_key(phone) if phone else "", product=p.product, app=row.app, role=p.role, roles=held, amr=amr,
        auth_time=now, sid=p.sid, must_change_password=False, ttl=ttl, legacy_id=lid,
    )
    await audit(db, actor_type="user", actor_id=user.id, action="user.step_up", entity="user", entity_id=user.id, ip=ip, detail={"product": p.product, "amr": amr})
    return {"access_token": access, "token_type": "bearer", "expires_in": int(ttl.total_seconds()), "amr": amr}
