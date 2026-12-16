/* =====================================================================
   GET /api/abonnement — offres, cryptos acceptées et réglages publics.
   Accessible SANS connexion (page d'accueil). Si l'utilisateur est
   connecté, ajoute sa situation : accès, essai disponible, commande
   en cours, code de parrainage.
   Lance aussi les tâches périodiques en arrière-plan (lib/taches.js).
   ===================================================================== */

import { one } from "../../../lib/db.js";
import { json } from "../../../lib/http.js";
import { hasStrategyAccess, readSession } from "../../../lib/session.js";
import { codeParrainage, cguOk, expirerCommandes, getReglages, SELECT_PAIEMENT, vuePaiement } from "../../../lib/abonnement.js";
import { lancerTachesEnFond } from "../../../lib/taches.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  const reglages = await getReglages(sql);

  const plans = await sql.query(`
    select id, nom, description, duree_jours, prix_usd::float as prix_usd, badge, avantages
    from abonnement_plans where actif order by ordre, prix_usd`);
  const moyens = await sql.query(`
    select id, nom, reseau, reseau_libelle, stable, consigne,
           (reseau <> 'manuel') as verification_auto
    from paiement_moyens where actif order by ordre, id`);

  const reponse = {
    ventes_ouvertes: reglages.ventes_ouvertes,
    essai_jours: reglages.essai_jours,
    parrainage_jours: reglages.parrainage_jours,
    cgu_version: reglages.cgu_version,
    nom_vendeur: reglages.nom_vendeur,
    contact: reglages.contact,
    expiration_paiement_min: reglages.expiration_paiement_min,
    plans, moyens, moi: null,
  };

  const uid = await readSession(context.request, context.env.SESSION_SECRET).catch(() => null);
  const user = uid ? await one(sql, "select * from profiles where id = $1 and is_active", [uid]) : null;
  if (user) {
    await expirerCommandes(sql, user.id);
    const ouverte = await one(sql, `${SELECT_PAIEMENT}
      where p.user_id = $1 and p.statut in ('en_attente', 'verification', 'a_verifier')
      order by p.cree_le desc limit 1`, [user.id]);
    const deja = await one(sql, `select
        exists (select 1 from paiements where user_id = $1 and statut = 'valide' and prix_usd > 0) as a_paye,
        (select count(*)::int from parrainages where parrain_id = $1) as filleuls`, [user.id]);
    const acces = hasStrategyAccess(user);
    reponse.moi = {
      acces,
      admin: user.role === "admin",
      jusqu_au: user.strategy_access ? user.strategy_access_until : null,
      illimite: user.role === "admin" || (user.strategy_access && !user.strategy_access_until),
      essai_disponible: reglages.ventes_ouvertes && reglages.essai_jours > 0 && !user.essai_utilise_le && !deja.a_paye && !acces,
      essai_utilise: !!user.essai_utilise_le,
      cgu_ok: cguOk(user, reglages),
      code_parrainage: await codeParrainage(sql, user),
      parrain_defini: !!user.parrain_id,
      peut_saisir_parrain: !user.parrain_id && !deja.a_paye,
      filleuls: deja.filleuls,
      paiement_ouvert: ouverte ? vuePaiement(ouverte) : null,
    };
  }

  lancerTachesEnFond(context); // rappels, vérifications, performances (au plus toutes les 20 min)
  return json(reponse);
}
