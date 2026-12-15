/* GET /api/admin/users — tous les utilisateurs (vue admin_users_overview) */
import { json } from "../../../../lib/http.js";
import { requireAdmin } from "../../../../lib/session.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const users = await sql.query("select * from admin_users_overview order by created_at desc");
  return json({ users });
}
