/* =====================================================================
   /api/admin/strategies — GET : toutes les stratégies · POST : création
   ===================================================================== */

import { one } from "../../../../lib/db.js";
import { json, readJson } from "../../../../lib/http.js";
import { bumpConfigVersion } from "../../../../lib/kv.js";
import { requireAdmin } from "../../../../lib/session.js";
import { strategyFields } from "../../../../lib/strategies.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const strategies = await sql.query(`select st.*, s.symbol, s.market from strategies st
                                      join symbols s on s.id = st.symbol_id order by st.created_at desc`);
  return json({ strategies });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  const admin = await requireAdmin(context, sql);
  const f = strategyFields(await readJson(context.request));
  const row = await one(sql, `
    insert into strategies (name, type, symbol_id, timeframe, description, params, is_active, created_by)
    values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8) returning id`,
    [f.name, f.type, f.symbol_id, f.timeframe, f.description, f.params, f.is_active, admin.id]);
  await bumpConfigVersion(context.env);
  return json({ id: row.id }, 201);
}
