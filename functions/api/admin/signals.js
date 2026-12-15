/* GET /api/admin/signals — 100 derniers signaux (tous utilisateurs) */
import { json } from "../../../lib/http.js";
import { requireAdmin } from "../../../lib/session.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const signals = await sql.query(`select id, source, symbol, timeframe, direction, title, created_at
                                   from signals order by created_at desc limit 100`);
  return json({ signals });
}
