/* GET /api/admin/log — 100 derniers envois avec l'e-mail du destinataire */
import { json } from "../../../lib/http.js";
import { requireAdmin } from "../../../lib/session.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const log = await sql.query(`select l.channel, l.success, l.error, l.created_at, p.email
                               from notification_log l left join profiles p on p.id = l.user_id
                               order by l.created_at desc limit 100`);
  return json({ log });
}
