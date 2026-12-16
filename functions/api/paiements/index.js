/* =====================================================================
   /api/paiements — commandes de l'utilisateur connecté
     GET  : ses 30 dernières commandes (avec les reçus)
     POST : { plan_id, moyen_id, code_promo? } → nouvelle commande
            (adresse, montant exact unique, délai de paiement)
   ===================================================================== */

import { one } from "../../../lib/db.js";
import { HttpError, json, readJson } from "../../../lib/http.js";
import { requireUser } from "../../../lib/session.js";
import {
  cguOk, creerPaiement, exigerVentesOuvertes, expirerCommandes, lireCodePromo, SELECT_PAIEMENT, vuePaiement,
} from "../../../lib/abonnement.js";
import * as v from "../../../lib/validate.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  await expirerCommandes(sql, user.id);
  const rows = await sql.query(`${SELECT_PAIEMENT} where p.user_id = $1 order by p.cree_le desc limit 30`, [user.id]);
  return json({ paiements: rows.map(vuePaiement) });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const reglages = await exigerVentesOuvertes(sql);
  if (!cguOk(user, reglages)) throw new HttpError(400, "Accepte d'abord les conditions d'utilisation");

  const body = await readJson(context.request);
  const planId = v.int(body.plan_id, "Offre", 1, 1e9);
  const plan = await one(sql, "select * from abonnement_plans where id = $1 and actif", [planId]);
  if (!plan) throw new HttpError(404, "Offre introuvable ou retirée");
  const promo = await lireCodePromo(sql, body.code_promo, planId);

  // Le moyen de paiement n'est pas nécessaire si le code promo rend l'offre gratuite
  let moyen = null;
  if (body.moyen_id !== undefined && body.moyen_id !== null) {
    moyen = await one(sql, "select * from paiement_moyens where id = $1 and actif",
      [v.int(body.moyen_id, "Moyen de paiement", 1, 1e9)]);
    if (!moyen) throw new HttpError(404, "Moyen de paiement indisponible");
  }
  const gratuit = promo?.type === "pourcentage" && promo.valeur >= 100;
  if (!moyen && !gratuit) throw new HttpError(400, "Choisis une crypto");

  const p = await creerPaiement(sql, context.env, user, { plan, moyen, promo, reglages });
  const complet = await one(sql, `${SELECT_PAIEMENT} where p.id = $1`, [p.id]);
  return json({ paiement: vuePaiement(complet) }, 201);
}
