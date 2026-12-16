/* =====================================================================
   POST /api/abonnement/parrain { code } — enregistre le parrain
   (lien d'invitation ou code saisi). Possible tant que le compte n'a
   jamais payé ; impossible de se parrainer soi-même.
   ===================================================================== */

import { one } from "../../../lib/db.js";
import { HttpError, json, readJson } from "../../../lib/http.js";
import { requireUser } from "../../../lib/session.js";

export async function onRequestPost(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const body = await readJson(context.request);
  const code = String(body.code || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(code)) throw new HttpError(400, "Code de parrainage invalide");

  const parrain = await one(sql, "select id from profiles where code_parrainage = $1 and is_active", [code]);
  if (!parrain) throw new HttpError(404, "Code de parrainage inconnu");
  if (parrain.id === user.id) throw new HttpError(400, "Tu ne peux pas utiliser ton propre code");

  const ok = await one(sql, `
    update profiles set parrain_id = $2
    where id = $1 and parrain_id is null
      and not exists (select 1 from paiements where user_id = $1 and statut = 'valide' and prix_usd > 0)
    returning id`, [user.id, parrain.id]);
  if (!ok) throw new HttpError(400, "Un parrain est déjà enregistré (ou le compte a déjà payé)");
  return json({ ok: true });
}
