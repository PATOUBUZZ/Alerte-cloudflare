/* =====================================================================
   GET /api/admin/abonnement/revenus — tableau de bord de l'abonnement :
   abonnés actifs, essais, revenus, paiements à vérifier, fins proches.
   ===================================================================== */

import { one } from "../../../../lib/db.js";
import { json } from "../../../../lib/http.js";
import { requireAdmin } from "../../../../lib/session.js";
import { getReglages } from "../../../../lib/abonnement.js";
import { lancerTachesEnFond } from "../../../../lib/taches.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const reglages = await getReglages(sql);
  const chiffres = await one(sql, `
    with actifs as (
      select p.* from profiles p
      where p.role <> 'admin' and p.is_active and p.strategy_access
        and (p.strategy_access_until is null or p.strategy_access_until > now())
    ), payeurs as (select distinct user_id from paiements where statut = 'valide' and prix_usd > 0)
    select
      (select count(*)::int from actifs a where a.id in (select user_id from payeurs)) as abonnes_payants,
      (select count(*)::int from actifs a where a.essai_utilise_le is not null and a.id not in (select user_id from payeurs)) as essais_actifs,
      (select count(*)::int from actifs) as acces_actifs,
      (select coalesce(sum(prix_usd), 0)::float from paiements where statut = 'valide' and valide_le >= date_trunc('month', now())) as revenus_mois,
      (select count(*)::int from paiements where statut = 'valide' and prix_usd > 0 and valide_le >= date_trunc('month', now())) as ventes_mois,
      (select coalesce(sum(prix_usd), 0)::float from paiements where statut = 'valide') as revenus_total,
      (select count(*)::int from paiements where statut = 'a_verifier') as a_verifier,
      (select count(*)::int from paiements where statut in ('en_attente', 'verification')) as en_cours,
      (select count(*)::int from parrainages) as parrainages,
      (select count(*)::int from profiles where essai_utilise_le is not null) as essais_total,
      (select count(*)::int from profiles where essai_utilise_le is not null and id in (select user_id from payeurs)) as essais_convertis`);
  const mois = await sql.query(`
    select to_char(date_trunc('month', valide_le), 'YYYY-MM') as mois, coalesce(sum(prix_usd), 0)::float as revenus,
           count(*) filter (where prix_usd > 0)::int as ventes
    from paiements where statut = 'valide' and valide_le > now() - interval '12 months'
    group by 1 order by 1`);
  const fins = await sql.query(`
    select email, full_name, strategy_access_until as fin from profiles
    where role <> 'admin' and strategy_access and strategy_access_until between now() and now() + interval '7 days'
    order by strategy_access_until limit 20`);
  lancerTachesEnFond(context);
  return json({ ventes_ouvertes: reglages.ventes_ouvertes, chiffres, mois, fins });
}
