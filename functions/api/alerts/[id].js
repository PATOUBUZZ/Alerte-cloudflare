/* =====================================================================
   /api/alerts/:id — modifier (PATCH) ou supprimer (DELETE) SA propre alerte.
   Modifier le niveau, la condition, ou réactiver l'alerte la "réarme".
   ===================================================================== */

import { buildSet, one } from "../../../lib/db.js";
import { HttpError, json, readJson } from "../../../lib/http.js";
import { bumpConfigVersion } from "../../../lib/kv.js";
import { requireUser } from "../../../lib/session.js";
import * as v from "../../../lib/validate.js";

const EDITABLE = ["is_active", "target_price", "condition", "note", "repeat", "cooldown_minutes", "armed"];

export async function onRequestPatch(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const id = v.uuid(context.params.id);
  const current = await one(sql, "select * from price_alerts where id = $1 and user_id = $2", [id, user.id]);
  if (!current) throw new HttpError(404, "Alerte introuvable");

  const fields = v.pick(await readJson(context.request), {
    is_active: (x) => v.bool(x, "Actif"),
    target_price: (x) => v.positiveNumber(x, "Niveau de prix"),
    condition: (x) => v.oneOf(x, "Condition", v.CONDITIONS),
    note: (x) => v.text(x, "Note", 200, { optional: true }),
    repeat: (x) => v.bool(x, "Répéter"),
    cooldown_minutes: (x) => v.int(x, "Délai", 1, 10080),
  });
  const rearm = ("target_price" in fields && Number(fields.target_price) !== Number(current.target_price))
    || ("condition" in fields && fields.condition !== current.condition)
    || (fields.is_active === true && !current.is_active);
  if (rearm) fields.armed = true;

  const set = buildSet(fields, EDITABLE, 3);
  if (!set) throw new HttpError(400, "Aucune modification");
  await sql.query(`update price_alerts set ${set.clause} where id = $1 and user_id = $2`, [id, user.id, ...set.values]);
  await bumpConfigVersion(context.env);
  return json({ ok: true });
}

export async function onRequestDelete(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const rows = await sql.query("delete from price_alerts where id = $1 and user_id = $2 returning id",
    [v.uuid(context.params.id), user.id]);
  if (!rows.length) throw new HttpError(404, "Alerte introuvable");
  await bumpConfigVersion(context.env);
  return json({ ok: true });
}
