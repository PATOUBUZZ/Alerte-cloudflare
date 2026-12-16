/* POST /api/abonnement/promo { code, plan_id } — aperçu du prix avec un code promo */
import { one } from "../../../lib/db.js";
import { HttpError, json, readJson } from "../../../lib/http.js";
import { requireUser } from "../../../lib/session.js";
import { appliquerPromo, lireCodePromo } from "../../../lib/abonnement.js";
import * as v from "../../../lib/validate.js";

export async function onRequestPost(context) {
  const { sql } = context.data;
  await requireUser(context, sql);
  const body = await readJson(context.request);
  const planId = v.int(body.plan_id, "Offre", 1, 1e9);
  const plan = await one(sql, "select * from abonnement_plans where id = $1 and actif", [planId]);
  if (!plan) throw new HttpError(404, "Offre introuvable");
  const promo = await lireCodePromo(sql, body.code, planId);
  if (!promo) throw new HttpError(400, "Saisis un code promo");
  const r = appliquerPromo(plan, promo);
  return json({
    code: promo.code, ...r,
    message: promo.type === "jours" ? `+${promo.valeur} jours offerts` : `-${promo.valeur} %`,
  });
}
