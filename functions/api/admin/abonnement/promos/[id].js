/* /api/admin/abonnement/promos/:id — PATCH (modifier, activer/désactiver) · DELETE */
import { buildSet, one } from "../../../../../lib/db.js";
import { HttpError, json, readJson } from "../../../../../lib/http.js";
import { requireAdmin } from "../../../../../lib/session.js";
import { validerPromo } from "../../../../../lib/abonnementAdmin.js";
import * as v from "../../../../../lib/validate.js";

export async function onRequestPatch(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const id = v.int(context.params.id, "Code", 1, 1e9);
  const set = buildSet(validerPromo(await readJson(context.request), false),
    ["code", "type", "valeur", "plan_ids", "utilisations_max", "expire_le", "actif"]);
  if (!set) throw new HttpError(400, "Rien à modifier");
  const promo = await one(sql, `update codes_promo set ${set.clause} where id = $${set.next} returning *`, [...set.values, id]);
  if (!promo) throw new HttpError(404, "Code introuvable");
  return json({ promo });
}

export async function onRequestDelete(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  await sql.query("delete from codes_promo where id = $1", [v.int(context.params.id, "Code", 1, 1e9)]);
  return json({ ok: true });
}
