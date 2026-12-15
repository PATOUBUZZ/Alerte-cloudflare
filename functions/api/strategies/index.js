/* =====================================================================
   GET /api/strategies — stratégies intégrées visibles par l'utilisateur.
   Sans accès accordé par l'admin : { locked: true } et aucune donnée.
   ===================================================================== */

import { json } from "../../../lib/http.js";
import { hasStrategyAccess, requireUser } from "../../../lib/session.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  if (!hasStrategyAccess(user)) return json({ locked: true, strategies: [] });

  const strategies = await sql.query(`
    select st.id, st.name, st.type, st.timeframe, st.description, st.last_signal_at, s.symbol,
           exists (select 1 from strategy_mutes m where m.user_id = $1 and m.strategy_id = st.id) as muted
    from strategies st join symbols s on s.id = st.symbol_id
    where st.is_active order by st.name`, [user.id]);
  return json({ locked: false, strategies, access_until: user.strategy_access_until, role: user.role });
}
