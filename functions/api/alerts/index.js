/* =====================================================================
   /api/alerts — FONCTION 1 : alertes de prix de l'utilisateur connecté
     GET  : liste
     POST : création (limite max_price_alerts vérifiée par le trigger SQL)
   ===================================================================== */

import { one } from "../../../lib/db.js";
import { json, readJson } from "../../../lib/http.js";
import { bumpConfigVersion } from "../../../lib/kv.js";
import { requireUser } from "../../../lib/session.js";
import * as v from "../../../lib/validate.js";

const ALERT_COLUMNS = `
  a.id, a.symbol_id, a.condition, a.target_price, a.note, a.is_active, a.repeat, a.cooldown_minutes,
  a.armed, a.last_price, a.last_checked_at, a.last_triggered_at, a.triggered_count, a.created_at,
  s.symbol, s.price_decimals`;

export async function onRequestGet(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const [alerts, key] = await Promise.all([
    sql.query(`select ${ALERT_COLUMNS} from price_alerts a join symbols s on s.id = a.symbol_id
               where a.user_id = $1 order by a.created_at desc`, [user.id]),
    one(sql, "select status from api_keys where user_id = $1", [user.id]),
  ]);
  return json({ alerts, max: user.max_price_alerts, key_status: key?.status ?? null });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const b = await readJson(context.request);

  const row = await one(sql, `
    insert into price_alerts (user_id, symbol_id, condition, target_price, note, repeat, cooldown_minutes)
    values ($1, $2, $3, $4, $5, $6, $7) returning id`, [
    user.id,
    v.int(b.symbol_id, "Instrument", 1, 1e9),
    v.oneOf(b.condition, "Condition", v.CONDITIONS),
    v.positiveNumber(b.target_price, "Niveau de prix"),
    v.text(b.note, "Note", 200, { optional: true }),
    b.repeat === undefined ? false : v.bool(b.repeat, "Répéter"),
    b.cooldown_minutes === undefined ? 30 : v.int(b.cooldown_minutes, "Délai", 1, 10080),
  ]);
  await bumpConfigVersion(context.env);
  return json({ id: row.id }, 201);
}
