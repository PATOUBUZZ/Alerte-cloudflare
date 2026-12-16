/* =====================================================================
   /api/abonnement/cgu
     GET  : texte des conditions d'utilisation et avertissement sur les risques (public)
     POST : { version } → l'utilisateur connecté accepte cette version
   ===================================================================== */

import { HttpError, json, readJson } from "../../../lib/http.js";
import { requireUser } from "../../../lib/session.js";
import { getReglages } from "../../../lib/abonnement.js";

export async function onRequestGet(context) {
  const r = await getReglages(context.data.sql);
  return json({ version: r.cgu_version, texte: r.cgu_texte, nom_vendeur: r.nom_vendeur, contact: r.contact, maj: r.updated_at });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const body = await readJson(context.request);
  const r = await getReglages(sql);
  if (Number(body.version) !== r.cgu_version) throw new HttpError(409, "Les conditions ont changé : relis-les avant d'accepter");
  await sql.query("update profiles set cgu_version_acceptee = $2, cgu_acceptees_le = now() where id = $1", [user.id, r.cgu_version]);
  return json({ ok: true, version: r.cgu_version });
}
