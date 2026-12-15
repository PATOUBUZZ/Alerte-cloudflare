/* =====================================================================
   PATCH /api/admin/users/:id — l'admin règle un compte :
   actif, accès aux stratégies (+ date de fin), limite d'alertes, rôle.
   Un admin ne peut ni se suspendre ni se rétrograder lui-même.
   ===================================================================== */

import { buildSet } from "../../../../lib/db.js";
import { HttpError, json, readJson } from "../../../../lib/http.js";
import { bumpConfigVersion } from "../../../../lib/kv.js";
import { requireAdmin } from "../../../../lib/session.js";
import * as v from "../../../../lib/validate.js";

const EDITABLE = ["is_active", "strategy_access", "strategy_access_until", "max_price_alerts", "role"];

export async function onRequestPatch(context) {
  const { sql } = context.data;
  const admin = await requireAdmin(context, sql);
  const id = v.uuid(context.params.id);
  const fields = v.pick(await readJson(context.request), {
    is_active: (x) => v.bool(x, "Actif"),
    strategy_access: (x) => v.bool(x, "Accès stratégies"),
    strategy_access_until: (x) => v.isoDate(x, "Date de fin"),
    max_price_alerts: (x) => v.int(x, "Max alertes", 0, 500),
    role: (x) => v.oneOf(x, "Rôle", ["user", "admin"]),
  });
  if (id === admin.id && (fields.is_active === false || fields.role === "user")) {
    throw new HttpError(400, "Tu ne peux pas te suspendre ou te retirer le rôle admin");
  }
  const set = buildSet(fields, EDITABLE, 2);
  if (!set) throw new HttpError(400, "Aucune modification");
  const rows = await sql.query(`update profiles set ${set.clause} where id = $1 returning id`, [id, ...set.values]);
  if (!rows.length) throw new HttpError(404, "Utilisateur introuvable");
  await bumpConfigVersion(context.env);
  return json({ ok: true });
}
