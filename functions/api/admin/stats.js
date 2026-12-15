/* GET /api/admin/stats — chiffres du tableau de bord + état du moteur (KV) */
import { one } from "../../../lib/db.js";
import { json } from "../../../lib/http.js";
import { getHeartbeat } from "../../../lib/kv.js";
import { requireAdmin } from "../../../lib/session.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const row = await one(sql, "select admin_dashboard_stats() as stats");
  return json({ stats: row.stats, heartbeat: await getHeartbeat(context.env),
    heartbeat_cloud: await getHeartbeat(context.env, "engine_heartbeat_cloud") });
}
