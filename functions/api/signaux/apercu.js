/* =====================================================================
   GET /api/signaux/apercu — derniers signaux des stratégies, SANS les
   niveaux (aperçu flouté pour les comptes non abonnés).
   ===================================================================== */

import { json } from "../../../lib/http.js";
import { requireUser } from "../../../lib/session.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireUser(context, sql);
  const signaux = await sql.query(`
    select s.symbol, s.timeframe, s.created_at, coalesce(s.payload->>'kind', 'entry') as kind
    from signals s
    where s.source::text in ('confluence', 'divergence', 'ipa')
    order by s.created_at desc limit 5`);
  const compte = await sql.query(`
    select count(*)::int as n from signals
    where source::text in ('confluence', 'divergence', 'ipa') and created_at > now() - interval '30 days'`);
  return json({ signaux, total_30j: compte[0]?.n ?? 0 });
}
