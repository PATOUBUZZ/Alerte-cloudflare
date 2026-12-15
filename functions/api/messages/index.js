/* =====================================================================
   GET /api/messages — messagerie interne de l'utilisateur (cloche 🔔)
   Renvoie les 50 derniers messages et le nombre de non lus.
   ===================================================================== */

import { one } from "../../../lib/db.js";
import { json } from "../../../lib/http.js";
import { requireUser } from "../../../lib/session.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const [messages, unread] = await Promise.all([
    sql.query(`select id, kind, title, body, read_at, created_at from user_notifications
               where user_id = $1 order by created_at desc limit 50`, [user.id]),
    one(sql, "select count(*)::int as n from user_notifications where user_id = $1 and read_at is null", [user.id]),
  ]);
  return json({ messages, unread: unread.n });
}
