/* =====================================================================
   POST /api/admin/abonnement/paiements/:id
     { action: "valider",    note? } → accès prolongé + reçu (validation manuelle)
     { action: "rejeter",    note  } → refus (le client est prévenu)
     { action: "reverifier" }        → relance la vérification sur la blockchain
   ===================================================================== */

import { one } from "../../../../../lib/db.js";
import { HttpError, json, readJson } from "../../../../../lib/http.js";
import { requireAdmin } from "../../../../../lib/session.js";
import { notifier, SELECT_PAIEMENT, validerPaiement, verifierPaiement, vuePaiement } from "../../../../../lib/abonnement.js";
import * as v from "../../../../../lib/validate.js";

export async function onRequestPost(context) {
  const { sql } = context.data;
  const admin = await requireAdmin(context, sql);
  const id = v.uuid(context.params.id, "Commande");
  const body = await readJson(context.request);
  const note = v.text(body.note, "Note", 300, { optional: true });
  const p = await one(sql, "select * from paiements where id = $1", [id]);
  if (!p) throw new HttpError(404, "Commande introuvable");

  if (body.action === "valider") {
    await validerPaiement(sql, context.env, id, { mode: "manuel", adminId: admin.id, message: "Validé par l'administrateur" });
    if (note) await sql.query("update paiements set note_admin = $2 where id = $1", [id, note]);
  } else if (body.action === "rejeter") {
    if (!["en_attente", "verification", "a_verifier", "expire"].includes(p.statut)) throw new HttpError(400, "Cette commande ne peut plus être refusée");
    await sql.query(`update paiements set statut = 'rejete', note_admin = $2, valide_par = $3, derniere_verif = now()
                     where id = $1`, [id, note, admin.id]);
    await notifier(sql, context.env, [p.user_id], "❌ Paiement refusé",
      `Ta commande ${p.reference} (${p.plan_nom}) n'a pas pu être validée.${note ? `\nMotif : ${note}` : ""}\n` +
      "Réponds à ce message ou contacte l'administrateur si tu penses qu'il s'agit d'une erreur.");
  } else if (body.action === "reverifier") {
    if (!p.tx_hash) throw new HttpError(400, "Aucune transaction enregistrée pour cette commande");
    if (p.statut === "a_verifier") await sql.query("update paiements set statut = 'verification' where id = $1", [id]);
    await verifierPaiement(sql, context.env, await one(sql, "select * from paiements where id = $1", [id]));
  } else {
    throw new HttpError(400, "Action inconnue");
  }
  const r = await one(sql, `${SELECT_PAIEMENT} where p.id = $1`, [id]);
  return json({ paiement: vuePaiement(r) });
}
