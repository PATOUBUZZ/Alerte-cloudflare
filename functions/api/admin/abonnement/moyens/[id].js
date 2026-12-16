/* =====================================================================
   /api/admin/abonnement/moyens/:id
     PATCH  : modifier (les commandes déjà créées gardent l'ancienne adresse)
     DELETE : supprimer
     POST   : { tx_hash } → TEST de vérification d'une transaction réelle
              (pour contrôler la configuration avant d'ouvrir les ventes)
   ===================================================================== */

import { buildSet, one } from "../../../../../lib/db.js";
import { HttpError, json, readJson } from "../../../../../lib/http.js";
import { requireAdmin } from "../../../../../lib/session.js";
import { COLONNES_MOYEN, validerMoyen } from "../../../../../lib/abonnementAdmin.js";
import { depuisUnites, normaliserHash, verifierTransaction } from "../../../../../lib/blockchain.js";
import * as v from "../../../../../lib/validate.js";

async function lire(sql, id) {
  const m = await one(sql, "select * from paiement_moyens where id = $1", [id]);
  if (!m) throw new HttpError(404, "Moyen de paiement introuvable");
  return m;
}

export async function onRequestPatch(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const id = v.int(context.params.id, "Moyen", 1, 1e9);
  const actuel = await lire(sql, id);
  const set = buildSet(validerMoyen(await readJson(context.request), actuel), COLONNES_MOYEN);
  if (!set) throw new HttpError(400, "Rien à modifier");
  const moyen = await one(sql, `update paiement_moyens set ${set.clause} where id = $${set.next} returning *`, [...set.values, id]);
  return json({ moyen });
}

export async function onRequestDelete(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const id = v.int(context.params.id, "Moyen", 1, 1e9);
  await sql.query("delete from paiement_moyens where id = $1", [id]);
  return json({ ok: true });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const id = v.int(context.params.id, "Moyen", 1, 1e9);
  const moyen = await lire(sql, id);
  const body = await readJson(context.request);
  const hash = normaliserHash(moyen.reseau, body.tx_hash);
  if (!hash) throw new HttpError(400, "Hash invalide pour ce réseau");
  const r = await verifierTransaction(context.env, moyen, hash, 0);
  return json({
    etat: r.etat, message: r.message, destinataire_ok: r.destinataire_ok ?? null,
    montant: r.unites !== undefined ? depuisUnites(r.unites, moyen.decimales) : null,
    confirmations: r.confirmations ?? null,
    date: r.horodatage ? new Date(r.horodatage).toISOString() : null,
  });
}
