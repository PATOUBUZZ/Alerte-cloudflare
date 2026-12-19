/* =====================================================================
   GET /api/signals — historique : alertes de prix de l'utilisateur
   + signaux des stratégies s'il a l'accès.
   ===================================================================== */

import { json } from "../../lib/http.js";
import { hasStrategyAccess, requireUser } from "../../lib/session.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const signals = await sql.query(`
    select id, source, symbol, timeframe, direction, price, title, message, payload, created_at
    from signals
    where user_id = $1 or ($2 and source::text in ('confluence', 'divergence', 'ipa'))
    order by created_at desc limit 60`, [user.id, hasStrategyAccess(user)]);
  return json({ signals });
}
