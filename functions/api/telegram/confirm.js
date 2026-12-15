/* =====================================================================
   POST /api/telegram/confirm  { code }
   Vérifie le code reçu sur Telegram et lie définitivement le Chat ID.
   5 essais maximum, code valable 15 minutes.
   ===================================================================== */

import { one } from "../../../lib/db.js";
import { HttpError, json, readJson } from "../../../lib/http.js";
import { bumpConfigVersion } from "../../../lib/kv.js";
import { publicProfile, requireUser } from "../../../lib/session.js";

export async function onRequestPost(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const code = String((await readJson(context.request)).code ?? "").trim();

  if (!user.telegram_verify_chat || !user.telegram_verify_code) throw new HttpError(400, "Aucune vérification en cours");
  if (new Date(user.telegram_verify_expires) < new Date()) throw new HttpError(400, "Code expiré : redemande un code");
  if (user.telegram_verify_attempts >= 5) throw new HttpError(429, "Trop d'essais : redemande un code");

  if (code !== user.telegram_verify_code) {
    await sql.query("update profiles set telegram_verify_attempts = telegram_verify_attempts + 1 where id = $1", [user.id]);
    throw new HttpError(400, "Code incorrect");
  }

  // Un chat Telegram ne peut appartenir qu'à un seul compte
  await sql.query("update profiles set telegram_chat_id = null where telegram_chat_id = $1 and id <> $2",
    [user.telegram_verify_chat, user.id]);
  const profile = await one(sql, `
    update profiles set telegram_chat_id = telegram_verify_chat, notify_telegram = true,
      telegram_verify_chat = null, telegram_verify_code = null, telegram_verify_expires = null,
      telegram_verify_attempts = 0, telegram_verify_status = null, telegram_verify_error = null
    where id = $1 returning *`, [user.id]);
  await bumpConfigVersion(context.env);
  return json({ profile: publicProfile(profile) });
}
