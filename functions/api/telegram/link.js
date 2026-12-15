/* =====================================================================
   POST /api/telegram/link — code de liaison Telegram (valable 15 min).
   Le navigateur ouvre ensuite https://t.me/<bot>?start=<code> ;
   le bot du moteur reçoit "/start <code>" et enregistre le chat_id.
   ===================================================================== */

import { randomHex } from "../../../lib/crypto.js";
import { json } from "../../../lib/http.js";
import { requireUser } from "../../../lib/session.js";

export async function onRequestPost(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const code = randomHex(12); // 24 caractères hexadécimaux
  await sql.query(`update profiles set telegram_link_code = $2,
                   telegram_link_expires_at = now() + interval '15 minutes' where id = $1`, [user.id, code]);
  return json({ code });
}
