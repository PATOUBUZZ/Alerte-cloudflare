/* =====================================================================
   /api/admin/abonnement/performances
     GET  : trades suivis (ouverts et clôturés)
     POST : { signal_id, exclu } → retirer / remettre un trade dans les statistiques
            { action: "actualiser" } → lance les tâches tout de suite
   ===================================================================== */

import { one } from "../../../../lib/db.js";
import { HttpError, json, readJson } from "../../../../lib/http.js";
import { requireAdmin } from "../../../../lib/session.js";
import { lancerTaches } from "../../../../lib/taches.js";
import * as v from "../../../../lib/validate.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const trades = await sql.query(`
    select signal_id, strategie_nom, symbol, timeframe, direction, entree::float, stop::float, objectif::float,
           statut, sortie::float, r::float, exclu, signal_le, envoye_le, sortie_le, derniere_maj
    from performances_trades order by signal_le desc limit 100`);
  return json({ trades, cle_dediee: !!context.env.PERF_TWELVEDATA_KEY });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const body = await readJson(context.request);
  if (body.action === "actualiser") {
    return json({ bilan: await lancerTaches(sql, context.env, { force: true }) });
  }
  const id = v.int(body.signal_id, "Signal", 1, Number.MAX_SAFE_INTEGER);
  const t = await one(sql, "update performances_trades set exclu = $2 where signal_id = $1 returning signal_id, exclu",
    [id, v.bool(body.exclu, "Exclu")]);
  if (!t) throw new HttpError(404, "Trade introuvable");
  return json({ trade: t });
}
