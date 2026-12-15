/* =====================================================================
   lib/session.js — Session de connexion (cookie signé).

   Après vérification Google, l'API pose un cookie :
       __Host-ma_session = base64url({uid, exp}) . signature HMAC-SHA256
     • HttpOnly : illisible par JavaScript (protège contre le vol par XSS)
     • Secure + __Host- : HTTPS uniquement, pas de sous-domaine
     • SameSite=Lax : pas envoyé par les requêtes POST d'autres sites
   À chaque requête, le profil est relu en base : un compte suspendu par
   l'admin perd l'accès immédiatement, même avec un cookie valide.
   ===================================================================== */

import { one } from "./db.js";
import { HttpError } from "./http.js";
import { safeEqual } from "./crypto.js";

export const COOKIE_NAME = "__Host-ma_session";
const MAX_AGE = 30 * 24 * 3600; // 30 jours

const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlText = (s) => b64url(enc.encode(s));
const fromB64url = (s) => new TextDecoder().decode(
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)));

async function hmac(secret, data) {
  if (!secret || secret.length < 32) throw new HttpError(500, "SESSION_SECRET trop court (32 caractères minimum)");
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data))));
}

export async function createSessionCookie(userId, secret) {
  const payload = b64urlText(JSON.stringify({ uid: userId, exp: Math.floor(Date.now() / 1000) + MAX_AGE }));
  const token = `${payload}.${await hmac(secret, payload)}`;
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${MAX_AGE}`;
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function readCookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return null;
}

/** Renvoie l'id utilisateur du cookie s'il est authentique et non expiré. */
export async function readSession(request, secret) {
  const token = readCookie(request, COOKIE_NAME);
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !safeEqual(sig, await hmac(secret, payload))) return null;
  try {
    const data = JSON.parse(fromB64url(payload));
    if (typeof data.exp !== "number" || data.exp < Date.now() / 1000) return null;
    return data.uid;
  } catch {
    return null;
  }
}

/** Utilisateur connecté et actif, sinon erreur 401/403. */
export async function requireUser(context, sql) {
  const uid = await readSession(context.request, context.env.SESSION_SECRET);
  if (!uid) throw new HttpError(401, "Non connecté");
  const profile = await one(sql, "select * from profiles where id = $1", [uid]);
  if (!profile) throw new HttpError(401, "Compte introuvable");
  if (!profile.is_active) throw new HttpError(403, "Compte suspendu");
  return profile;
}

export async function requireAdmin(context, sql) {
  const profile = await requireUser(context, sql);
  if (profile.role !== "admin") throw new HttpError(403, "Réservé à l'administrateur");
  return profile;
}

/** Même règle que le moteur : admin, ou accès accordé et non expiré. */
export function hasStrategyAccess(p) {
  if (!p?.is_active) return false;
  if (p.role === "admin") return true;
  if (!p.strategy_access) return false;
  return !p.strategy_access_until || new Date(p.strategy_access_until) > new Date();
}

/** Profil sans les champs internes, pour le navigateur. */
export function publicProfile(p) {
  return {
    id: p.id, email: p.email, full_name: p.full_name, avatar_url: p.avatar_url, role: p.role,
    is_active: p.is_active, strategy_access: p.strategy_access, strategy_access_until: p.strategy_access_until,
    has_strategy_access: hasStrategyAccess(p), max_price_alerts: p.max_price_alerts,
    telegram_linked: p.telegram_chat_id !== null && p.telegram_chat_id !== undefined,
    notify_telegram: p.notify_telegram, notify_webhook: p.notify_webhook, notify_webpush: p.notify_webpush,
    webhook_url: p.webhook_url, webhook_format: p.webhook_format,
    theme: p.theme || "bleu-vert",
    // Chat ID affiché partiellement (••••1234) : utile pour vérifier la liaison
    telegram_chat_hint: p.telegram_chat_id ? `••••${String(p.telegram_chat_id).slice(-4)}` : null,
    telegram_verify_status: p.telegram_verify_status || null,
    telegram_verify_error: p.telegram_verify_error || null,
    telegram_verify_chat: p.telegram_verify_chat ? String(p.telegram_verify_chat) : null,
  };
}
