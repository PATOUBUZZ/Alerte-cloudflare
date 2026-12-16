/* /api/admin/abonnement/plans/:id — PATCH (modifier) · DELETE (supprimer) */
import { buildSet, one } from "../../../../../lib/db.js";
import { HttpError, json, readJson } from "../../../../../lib/http.js";
import { requireAdmin } from "../../../../../lib/session.js";
import * as v from "../../../../../lib/validate.js";
import { validerPlan } from "../../../../../lib/abonnementAdmin.js";

export async function onRequestPatch(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const id = v.int(context.params.id, "Offre", 1, 1e9);
  const set = buildSet(validerPlan(await readJson(context.request), false),
    ["nom", "description", "duree_jours", "prix_usd", "badge", "avantages", "ordre", "actif"]);
  if (!set) throw new HttpError(400, "Rien à modifier");
  const plan = await one(sql, `update abonnement_plans set ${set.clause} where id = $${set.next} returning *`, [...set.values, id]);
  if (!plan) throw new HttpError(404, "Offre introuvable");
  return json({ plan });
}

export async function onRequestDelete(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const id = v.int(context.params.id, "Offre", 1, 1e9);
  // Les commandes passées gardent une copie du nom et de la durée de l'offre
  await sql.query("delete from abonnement_plans where id = $1", [id]);
  return json({ ok: true });
}
