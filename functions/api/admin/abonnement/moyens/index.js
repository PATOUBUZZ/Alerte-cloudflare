/* =====================================================================
   /api/admin/abonnement/moyens — cryptos acceptées et TES adresses
     GET  : liste
     POST : nouveau moyen de paiement (voir lib/abonnementAdmin.js)
   ===================================================================== */

import { one } from "../../../../../lib/db.js";
import { json, readJson } from "../../../../../lib/http.js";
import { requireAdmin } from "../../../../../lib/session.js";
import { COLONNES_MOYEN, validerMoyen } from "../../../../../lib/abonnementAdmin.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const moyens = await sql.query(`
    select m.*, (select count(*)::int from paiements p where p.moyen_id = m.id and p.statut = 'valide') as paiements
    from paiement_moyens m order by ordre, id`);
  return json({ moyens });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const c = validerMoyen(await readJson(context.request));
  const cols = COLONNES_MOYEN.filter((k) => c[k] !== undefined);
  const moyen = await one(sql, `insert into paiement_moyens (${cols.join(", ")})
                                values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning *`,
  cols.map((k) => c[k]));
  return json({ moyen }, 201);
}
