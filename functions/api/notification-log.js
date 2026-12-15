/* GET /api/notification-log — 8 derniers envois de l'utilisateur */
import { json } from "../../lib/http.js";
import { requireUser } from "../../lib/session.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const log = await sql.query(`select channel, success, error, created_at from notification_log
                               where user_id = $1 order by created_at desc limit 8`, [user.id]);
  return json({ log });
}
