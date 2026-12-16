/* =====================================================================
   /api/admin/abonnement/plans — offres d'abonnement
     GET  : toutes les offres (actives ou non)
     POST : { nom, description, duree_jours, prix_usd, badge, avantages[], ordre, actif }
   ===================================================================== */

import { one } from "../../../../../lib/db.js";
import { json, readJson } from "../../../../../lib/http.js";
import { requireAdmin } from "../../../../../lib/session.js";
import { validerPlan } from "../../../../../lib/abonnementAdmin.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const plans = await sql.query(`
    select pl.*, pl.prix_usd::float as prix_usd,
           (select count(*)::int from paiements p where p.plan_id = pl.id and p.statut = 'valide') as ventes
    from abonnement_plans pl order by ordre, prix_usd`);
  return json({ plans });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const c = validerPlan(await readJson(context.request), true);
  const plan = await one(sql, `
    insert into abonnement_plans (nom, description, duree_jours, prix_usd, badge, avantages, ordre, actif)
    values ($1, $2, $3, $4, $5, $6, $7, $8) returning *`,
  [c.nom, c.description ?? null, c.duree_jours, c.prix_usd, c.badge ?? null, c.avantages ?? [], c.ordre ?? 0, c.actif ?? true]);
  return json({ plan }, 201);
}
