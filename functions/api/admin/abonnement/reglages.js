/* =====================================================================
   /api/admin/abonnement/reglages
     GET   : réglages de l'abonnement
     PATCH : { ventes_ouvertes, essai_jours, parrainage_jours,
               expiration_paiement_min, nom_vendeur, contact, cgu_texte }
             Modifier le texte des conditions crée une NOUVELLE version :
             chaque abonné devra les accepter de nouveau avant de payer.
   ===================================================================== */

import { buildSet, one } from "../../../../lib/db.js";
import { json, readJson } from "../../../../lib/http.js";
import { requireAdmin } from "../../../../lib/session.js";
import { getReglages } from "../../../../lib/abonnement.js";
import * as v from "../../../../lib/validate.js";

export async function onRequestGet(context) {
  await requireAdmin(context, context.data.sql);
  return json({ reglages: await getReglages(context.data.sql) });
}

export async function onRequestPatch(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const body = await readJson(context.request, 40000);
  const actuel = await getReglages(sql);
  const champs = v.pick(body, {
    ventes_ouvertes: (x) => v.bool(x, "Ventes ouvertes"),
    essai_jours: (x) => v.int(x, "Durée de l'essai", 0, 60),
    parrainage_jours: (x) => v.int(x, "Jours de parrainage", 0, 365),
    expiration_paiement_min: (x) => v.int(x, "Délai de paiement", 15, 1440),
    nom_vendeur: (x) => v.text(x, "Nom affiché", 80),
    contact: (x) => v.text(x, "Contact", 120, { optional: true }),
    cgu_texte: (x) => v.text(x, "Conditions", 20000),
  });
  if (champs.cgu_texte !== undefined && champs.cgu_texte !== actuel.cgu_texte) champs.cgu_version = actuel.cgu_version + 1;
  else delete champs.cgu_texte;
  const set = buildSet(champs, ["ventes_ouvertes", "essai_jours", "parrainage_jours", "expiration_paiement_min",
    "nom_vendeur", "contact", "cgu_texte", "cgu_version"]);
  if (!set) return json({ reglages: actuel });
  const reglages = await one(sql, `update abonnement_reglages set ${set.clause} where id returning *`, set.values);
  return json({ reglages });
}
