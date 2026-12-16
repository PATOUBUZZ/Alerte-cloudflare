/* =====================================================================
   lib/taches.js — Tâches périodiques de l'abonnement (sans toucher au
   moteur) :
     • commandes non payées → « expirée » ;
     • transactions en attente de confirmations → nouvelle vérification ;
     • rappels de fin d'abonnement (3 jours, 1 jour, expiré) ;
     • suivi des performances réelles des signaux.

   Déclenchement :
     1. automatiquement quand quelqu'un ouvre le site (au plus toutes les
        20 minutes, en arrière-plan : la page n'attend pas) ;
     2. par un réveil externe gratuit (cron-job.org) sur
        /api/cron/abonnement — voir le guide.
   ===================================================================== */

import { one } from "./db.js";
import { dateFr, expirerCommandes, notifier, verifierPaiement } from "./abonnement.js";
import { importerSignaux, suivreTrades } from "./performances.js";

const INTERVALLE_MIN = 20;

/** Verrou en base : une seule exécution toutes les 20 minutes. */
async function prendreVerrou(sql, force) {
  const row = await one(sql, `
    update abonnement_reglages set taches_derniere_execution = now()
    where id and ($1 or taches_derniere_execution is null
                  or taches_derniere_execution < now() - make_interval(mins => $2))
    returning ventes_ouvertes`, [force, force ? 1 : INTERVALLE_MIN]);
  return row;
}

export async function lancerTaches(sql, env, { force = false } = {}) {
  const verrou = await prendreVerrou(sql, force);
  if (!verrou) return { lance: false };
  const bilan = { lance: true };

  await expirerCommandes(sql);

  // Transactions en attente de confirmations (3 par passage)
  const enCours = await sql.query(`
    select * from paiements where statut = 'verification' and tx_hash is not null
      and (derniere_verif is null or derniere_verif < now() - interval '1 minute')
    order by derniere_verif nulls first limit 3`);
  for (const p of enCours) {
    try { await verifierPaiement(sql, env, p); } catch (err) { console.warn("Vérification :", err?.message); }
  }
  bilan.verifications = enCours.length;

  if (verrou.ventes_ouvertes) bilan.rappels = await envoyerRappels(sql, env);

  try {
    await importerSignaux(sql);
    bilan.performances = await suivreTrades(sql, env);
  } catch (err) {
    console.warn("Performances :", err?.message);
  }
  return bilan;
}

/** Version « en arrière-plan » (la réponse HTTP n'attend pas). */
export function lancerTachesEnFond(context) {
  const tache = lancerTaches(context.data.sql, context.env).catch((err) => console.warn("Tâches :", err?.message));
  if (typeof context.waitUntil === "function") context.waitUntil(tache);
  return tache;
}

// ---------------------------------------------------------------------
// Rappels : 3 jours avant, 1 jour avant, puis à l'expiration
// rappel_abonnement mémorise "<date de fin>|<étape>" pour ne jamais
// envoyer deux fois le même rappel.
// ---------------------------------------------------------------------
async function envoyerRappels(sql, env) {
  const comptes = await sql.query(`
    select id, strategy_access_until as fin, rappel_abonnement,
           extract(epoch from (strategy_access_until - now())) / 86400 as jours_restants
    from profiles
    where role <> 'admin' and is_active and strategy_access and strategy_access_until is not null
      and strategy_access_until between now() - interval '2 days' and now() + interval '3 days'
    limit 30`);
  let envoyes = 0;
  for (const c of comptes) {
    const j = Number(c.jours_restants);
    const etape = j <= 0 ? "0" : j <= 1 ? "1" : "3";
    const cle = `${new Date(c.fin).toISOString()}|${etape}`;
    if (c.rappel_abonnement === cle) continue;
    // Pas de rappel « 3 jours » si le « 1 jour » est déjà parti (ordre des passages)
    if (c.rappel_abonnement?.startsWith(new Date(c.fin).toISOString()) && c.rappel_abonnement.split("|")[1] < etape) continue;

    const [titre, texte] = etape === "0"
      ? ["⏰ Abonnement terminé", "Ton abonnement aux signaux est arrivé à son terme. Renouvelle-le depuis l'onglet Abonnement pour continuer à recevoir les signaux."]
      : [`⏳ Abonnement : ${etape === "1" ? "dernier jour" : "plus que 3 jours"}`,
        `Ton accès aux signaux se termine le ${dateFr(c.fin)}. Renouvelle-le depuis l'onglet Abonnement : les jours restants s'ajoutent à la nouvelle période.`];
    await notifier(sql, env, [c.id], titre, texte);
    await sql.query("update profiles set rappel_abonnement = $2 where id = $1", [c.id, cle]);
    envoyes++;
  }
  return envoyes;
}
