/* =====================================================================
   POST /api/telegram/verify  { chat_id }
   Liaison MANUELLE par Chat ID (en plus du bouton "Lier Telegram").

   Pour éviter qu'un utilisateur saisisse le Chat ID de quelqu'un d'autre,
   la liaison doit être CONFIRMÉE : le moteur envoie un code à 6 chiffres
   sur ce chat via le bot, puis l'utilisateur le recopie sur le site
   (POST /api/telegram/confirm).
   Le bot ne peut écrire qu'aux personnes qui l'ont démarré au moins une fois.
   ===================================================================== */

import { one } from "../../../lib/db.js";
import { HttpError, json, readJson } from "../../../lib/http.js";
import { bumpConfigVersion } from "../../../lib/kv.js";
import { publicProfile, requireUser } from "../../../lib/session.js";

export async function onRequestPost(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const b = await readJson(context.request);
  const chat = String(b.chat_id ?? "").trim();
  // Chat ID d'une conversation privée : nombre entier positif
  if (!/^\d{5,15}$/.test(chat)) throw new HttpError(400, "Chat ID invalide : uniquement des chiffres (ex. 123456789)");

  if (user.telegram_verify_status === "pending" && user.telegram_verify_expires &&
      new Date(user.telegram_verify_expires) - Date.now() > 14 * 60 * 1000) {
    throw new HttpError(429, "Un code vient d'être demandé : attends une minute");
  }

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
  const profile = await one(sql, `
    update profiles set telegram_verify_chat = $2, telegram_verify_code = $3,
      telegram_verify_expires = now() + interval '15 minutes', telegram_verify_attempts = 0,
      telegram_verify_status = 'pending', telegram_verify_error = null
    where id = $1 returning *`, [user.id, chat, code]);
  await bumpConfigVersion(context.env); // le moteur envoie le code au prochain contrôle (≈ 20 s)
  return json({ profile: publicProfile(profile) });
}
