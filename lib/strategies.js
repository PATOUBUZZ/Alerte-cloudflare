/* =====================================================================
   lib/strategies.js — Validation des stratégies saisies par l'admin.
   ===================================================================== */

import { HttpError } from "./http.js";
import * as v from "./validate.js";

// Filtres horaires (identiques à engine/strategies/time_filter.py)
const DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const RANGE_RE = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/;

/** Vérifie les paramètres sensibles ; lève une erreur 400 lisible sinon. */
export function checkStrategyParams(params) {
  const days = params.excluded_days;
  if (days !== undefined) {
    if (!Array.isArray(days)) throw new HttpError(400, 'excluded_days doit être une liste, ex. ["samedi", "dimanche"]');
    for (const d of days) {
      if (!DAYS.includes(String(d).trim().toLowerCase())) throw new HttpError(400, `Jour inconnu dans excluded_days : ${d}`);
    }
  }
  const hours = params.excluded_hours;
  if (hours !== undefined) {
    if (!Array.isArray(hours)) throw new HttpError(400, 'excluded_hours doit être une liste, ex. ["23:00-05:00"]');
    for (const h of hours) {
      const m = RANGE_RE.exec(String(h));
      if (!m) throw new HttpError(400, `Plage horaire invalide : ${h} (format HH:MM-HH:MM)`);
      const [h1, m1, h2, m2] = m.slice(1).map(Number);
      if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59) throw new HttpError(400, `Heure invalide dans : ${h}`);
      if (h1 * 60 + m1 === h2 * 60 + m2) throw new HttpError(400, `Plage vide : ${h}`);
    }
  }
  if (params.htf_timeframe !== undefined && !["1h", "4h", "1day"].includes(params.htf_timeframe)) {
    throw new HttpError(400, "htf_timeframe : 1h, 4h ou 1day");
  }
  if (params.htf_ma_period !== undefined) {
    const p = Number(params.htf_ma_period);
    if (!Number.isInteger(p) || p < 2 || p > 500) throw new HttpError(400, "htf_ma_period : entier entre 2 et 500");
  }
  // Options v4 (identiques à engine/strategies/confluence.py)
  if (params.entry_mode !== undefined && !["market", "limit_ma", "limit_atr"].includes(params.entry_mode)) {
    throw new HttpError(400, "entry_mode : market, limit_ma ou limit_atr");
  }
  if (params.limit_bars !== undefined) {
    const b = Number(params.limit_bars);
    if (!Number.isInteger(b) || b < 1 || b > 50) throw new HttpError(400, "limit_bars : entier entre 1 et 50");
  }
  // Stratégie IPA (identique à engine/strategies/ipa.py)
  if (params.setup !== undefined && !["sweep_fvg", "bos_ob", "both"].includes(params.setup)) {
    throw new HttpError(400, "setup : sweep_fvg, bos_ob ou both");
  }
  if (params.entry_level !== undefined && !["edge", "mid"].includes(params.entry_level)) {
    throw new HttpError(400, "entry_level : edge ou mid");
  }
  const sessions = params.sessions;
  if (sessions !== undefined) {
    if (!Array.isArray(sessions)) throw new HttpError(400, 'sessions doit être une liste, ex. ["07:00-10:00", "12:00-15:00"]');
    for (const h of sessions) {
      const m = RANGE_RE.exec(String(h));
      if (!m) throw new HttpError(400, `Session invalide : ${h} (format HH:MM-HH:MM)`);
      const [h1, m1, h2, m2] = m.slice(1).map(Number);
      if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59) throw new HttpError(400, `Heure invalide dans : ${h}`);
      if (h1 * 60 + m1 === h2 * 60 + m2) throw new HttpError(400, `Session vide : ${h}`);
    }
    if (params.session_filter === true && !sessions.length) throw new HttpError(400, "session_filter : indique au moins une session");
  }
  const ints = { swing_bars: [1, 10], liquidity_lookback: [20, 2000], sweep_valid_bars: [1, 200], ob_lookback: [1, 50] };
  for (const [key, [lo, hi]] of Object.entries(ints)) {
    if (params[key] === undefined) continue;
    const x = Number(params[key]);
    if (!Number.isInteger(x) || x < lo || x > hi) throw new HttpError(400, `${key} : entier entre ${lo} et ${hi}`);
  }
  for (const key of ["premium_discount", "session_filter", "prev_day_liquidity"]) {
    if (params[key] !== undefined && typeof params[key] !== "boolean") throw new HttpError(400, `${key} : true ou false`);
  }
  const ipaRanges = { fvg_min_atr: [0, 5], stop_buffer_atr: [0, 5], min_rr: [0, 20], max_rr: [0, 50], fallback_rr: [0.1, 20] };
  for (const [key, [lo, hi]] of Object.entries(ipaRanges)) {
    if (params[key] === undefined) continue;
    const x = Number(params[key]);
    if (typeof params[key] === "boolean" || !Number.isFinite(x) || x < lo || x > hi) {
      throw new HttpError(400, `${key} : nombre entre ${lo} et ${hi}`);
    }
  }
  // Filtre v5 : points pivots de la veille
  if (params.pivot_filter !== undefined && typeof params.pivot_filter !== "boolean") {
    throw new HttpError(400, "pivot_filter : true ou false");
  }
  const ranges = { pullback_atr: [0, 5], breakeven_r: [0, 10], atr_max_ratio: [0, 20], confirm_close_ratio: [0, 1],
    pivot_clearance_r: [0, 5] };
  for (const [key, [lo, hi]] of Object.entries(ranges)) {
    if (params[key] === undefined) continue;
    const x = Number(params[key]);
    if (typeof params[key] === "boolean" || !Number.isFinite(x) || x < lo || x > hi) {
      throw new HttpError(400, `${key} : nombre entre ${lo} et ${hi} (0 = désactivé)`);
    }
  }
  if (params.max_losses_per_day !== undefined) {
    const m = Number(params.max_losses_per_day);
    if (!Number.isInteger(m) || m < 0 || m > 20) throw new HttpError(400, "max_losses_per_day : entier entre 0 et 20");
  }
  return params;
}

const VALIDATORS = {
  name: (x) => v.text(x, "Nom", 80),
  type: (x) => v.oneOf(x, "Type", v.STRATEGY_TYPES),
  symbol_id: (x) => v.int(x, "Symbole", 1, 1e9),
  timeframe: (x) => v.oneOf(x, "Unité de temps", v.TIMEFRAMES),
  description: (x) => v.text(x, "Description", 200, { optional: true }),
  params: (x) => {
    if (typeof x !== "object" || x === null || Array.isArray(x)) throw new HttpError(400, "Paramètres JSON invalides");
    return JSON.stringify(checkStrategyParams(x));
  },
  is_active: (x) => v.bool(x, "Active"),
};

const DEFAULTS = { params: {}, is_active: true, description: null };

/** partial = true pour un PATCH (seulement les champs envoyés). */
export function strategyFields(body, partial = false) {
  if (partial) return v.pick(body, VALIDATORS);
  const out = {};
  for (const [key, check] of Object.entries(VALIDATORS)) {
    out[key] = check(key in body ? body[key] : DEFAULTS[key]);
  }
  return out;
}
