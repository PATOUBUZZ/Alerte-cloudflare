/* =====================================================================
   /api/paiements/:id — une commande de l'utilisateur connecté
     GET  : détail (et statut à jour)
     POST : { action: "hash", tx_hash } → enregistre la transaction et la vérifie
            { action: "verifier" }      → nouvelle vérification (15 s minimum entre deux)
            { action: "annuler" }       → annule une commande non payée
   ===================================================================== */

import { one } from "../../../lib/db.js";
import { HttpError, json, readJson } from "../../../lib/http.js";
import { requireUser } from "../../../lib/session.js";
import { normaliserHash } from "../../../lib/blockchain.js";
import { expirerCommandes, notifier, idsAdmins, SELECT_PAIEMENT, verifierPaiement, vuePaiement } from "../../../lib/abonnement.js";
import * as v from "../../../lib/validate.js";

async function lire(sql, id, userId) {
  const p = await one(sql, `${SELECT_PAIEMENT} where p.id = $1 and p.user_id = $2`, [id, userId]);
  if (!p) throw new HttpError(404, "Commande introuvable");
  return p;
}

export async function onRequestGet(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const id = v.uuid(context.params.id, "Commande");
  await expirerCommandes(sql, user.id);
  return json({ paiement: vuePaiement(await lire(sql, id, user.id)) });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const id = v.uuid(context.params.id, "Commande");
  const body = await readJson(context.request);
  await expirerCommandes(sql, user.id);
  let p = await lire(sql, id, user.id);

  if (body.action === "annuler") {
    if (p.statut !== "en_attente") throw new HttpError(400, "Cette commande ne peut plus être annulée");
    await sql.query("update paiements set statut = 'annule' where id = $1 and statut = 'en_attente'", [id]);
    return json({ paiement: vuePaiement(await lire(sql, id, user.id)) });
  }

  if (body.action === "hash") {
    if (!["en_attente", "expire"].includes(p.statut)) throw new HttpError(400, "Une transaction est déjà enregistrée pour cette commande");
    // Commande expirée depuis plus de 48 h : il faut en créer une nouvelle
    if (p.statut === "expire" && Date.now() - new Date(p.expire_le).getTime() > 48 * 3600 * 1000) {
      throw new HttpError(400, "Commande trop ancienne : crée une nouvelle commande");
    }
    const hash = normaliserHash(p.reseau, body.tx_hash);
    if (!hash) throw new HttpError(400, "Identifiant de transaction (hash) invalide pour ce réseau");
    try {
      await sql.query(`update paiements set tx_hash = $2, statut = 'verification', soumis_le = now(), verif_message = null
                       where id = $1`, [id, hash]);
    } catch (err) {
      if (err?.code !== "23505") throw err;
      if (String(err?.detail || err?.constraint || err?.message).includes("tx_hash")) {
        throw new HttpError(409, "Cette transaction a déjà été utilisée pour une autre commande");
      }
      // Montant repris entre-temps par une autre commande : contrôle manuel
      await sql.query(`update paiements set tx_hash = $2, statut = 'a_verifier', soumis_le = now(),
                       verif_message = 'Commande expirée puis payée : vérification par l''administrateur' where id = $1`, [id, hash]);
      const q = await lire(sql, id, user.id);
      await notifier(sql, context.env, await idsAdmins(sql), "💳 Paiement à vérifier",
        `${user.email} · ${q.plan_nom} · ${q.montant} ${q.moyen_libelle || ""}\nRéférence ${q.reference}`);
      return json({ paiement: vuePaiement(q) });
    }
    p = await lire(sql, id, user.id);
    p = await verifierPaiement(sql, context.env, p);
    return json({ paiement: vuePaiement(await lire(sql, id, user.id)) });
  }

  if (body.action === "verifier") {
    if (p.statut !== "verification") return json({ paiement: vuePaiement(p) });
    if (p.derniere_verif && Date.now() - new Date(p.derniere_verif).getTime() < 15000) {
      return json({ paiement: vuePaiement(p) });
    }
    await verifierPaiement(sql, context.env, p);
    return json({ paiement: vuePaiement(await lire(sql, id, user.id)) });
  }

  throw new HttpError(400, "Action inconnue");
}
