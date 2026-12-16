/* =====================================================================
   POST /api/abonnement/essai — essai gratuit (une seule fois par compte).
   Durée réglable dans Admin > Abonnement > Réglages (0 = pas d'essai).
   ===================================================================== */

import { one } from "../../../lib/db.js";
import { HttpError, json } from "../../../lib/http.js";
import { hasStrategyAccess, requireUser } from "../../../lib/session.js";
import { cguOk, dateFr, exigerVentesOuvertes, notifier, prolongerAcces } from "../../../lib/abonnement.js";

export async function onRequestPost(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const reglages = await exigerVentesOuvertes(sql);
  if (!reglages.essai_jours) throw new HttpError(400, "Pas d'essai gratuit pour le moment");
  if (!cguOk(user, reglages)) throw new HttpError(400, "Accepte d'abord les conditions d'utilisation");
  if (hasStrategyAccess(user)) throw new HttpError(400, "Tu as déjà accès aux signaux");

  // Verrou : la colonne n'est remplie qu'une fois (deux clics simultanés → un seul essai)
  const pris = await one(sql, `
    update profiles set essai_utilise_le = now()
    where id = $1 and essai_utilise_le is null
      and not exists (select 1 from paiements where user_id = $1 and statut = 'valide' and prix_usd > 0)
    returning id`, [user.id]);
  if (!pris) throw new HttpError(400, "L'essai gratuit a déjà été utilisé sur ce compte");

  const acces = await prolongerAcces(sql, context.env, user.id, reglages.essai_jours);
  await notifier(sql, context.env, [user.id], "🎉 Essai gratuit activé",
    `Tu reçois les signaux pendant ${reglages.essai_jours} jour${reglages.essai_jours > 1 ? "s" : ""}, jusqu'au ${dateFr(acces.apres)}. ` +
    "Pense à lier Telegram et à activer les notifications du téléphone pour ne rien manquer.");
  return json({ ok: true, jusqu_au: acces.apres });
}
