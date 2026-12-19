/* =====================================================================
   lib/validate.js — Validation des données reçues du navigateur.
   Chaque fonction renvoie une valeur propre ou lève une HttpError 400.
   ===================================================================== */

import { HttpError } from "./http.js";

const bad = (msg) => { throw new HttpError(400, msg); };

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuid(value, name = "id") {
  if (typeof value !== "string" || !UUID_RE.test(value)) bad(`${name} invalide`);
  return value;
}

export function bool(value, name) {
  if (typeof value !== "boolean") bad(`${name} doit être vrai ou faux`);
  return value;
}

export function int(value, name, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) bad(`${name} doit être un entier entre ${min} et ${max}`);
  return n;
}

export function positiveNumber(value, name) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 1e12) bad(`${name} doit être un nombre positif`);
  return n;
}

export function oneOf(value, name, choices) {
  if (!choices.includes(value)) bad(`${name} invalide`);
  return value;
}

export function text(value, name, max, { optional = false } = {}) {
  if (value === null || value === undefined || value === "") {
    if (optional) return null;
    bad(`${name} obligatoire`);
  }
  if (typeof value !== "string") bad(`${name} invalide`);
  const v = value.trim();
  if (v.length > max) bad(`${name} : ${max} caractères maximum`);
  return v || (optional ? null : bad(`${name} obligatoire`));
}

export function httpsUrl(value, name) {
  const v = text(value, name, 500, { optional: true });
  if (v === null) return null;
  let url;
  try { url = new URL(v); } catch { bad(`${name} invalide`); }
  if (url.protocol !== "https:") bad(`${name} doit commencer par https://`);
  return url.toString();
}

export function isoDate(value, name) {
  if (value === null || value === "") return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) bad(`${name} invalide`);
  return d.toISOString();
}

/** Garde seulement les clés présentes dans l'objet (PATCH partiel). */
export function pick(body, validators) {
  const out = {};
  for (const [key, check] of Object.entries(validators)) {
    if (Object.prototype.hasOwnProperty.call(body, key)) out[key] = check(body[key]);
  }
  return out;
}

export const CONDITIONS = ["above", "below", "cross"];
export const TIMEFRAMES = ["1min", "5min", "15min", "30min", "1h", "4h", "1day"];
export const STRATEGY_TYPES = ["confluence", "divergence", "ipa"];
export const MARKETS = ["forex", "crypto", "index"];
export const WEBHOOK_FORMATS = ["json", "ntfy", "discord"];
