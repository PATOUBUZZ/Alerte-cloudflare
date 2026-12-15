/* =====================================================================
   /api/admin/backtests
     GET  : liste des backtests (sans le détail des trades)
     POST : lance un backtest { strategy_id, params?, bars, spread,
            risk_percent, initial_capital, split_ratio, label? }
            La configuration de la stratégie est copiée au lancement ;
            "params" permet de tester d'autres réglages SANS modifier
            la stratégie.
   ===================================================================== */

import { one } from "../../../../lib/db.js";
import { HttpError, json, readJson } from "../../../../lib/http.js";
import { bumpConfigVersion } from "../../../../lib/kv.js";
import { requireAdmin } from "../../../../lib/session.js";
import { checkStrategyParams } from "../../../../lib/strategies.js";
import * as v from "../../../../lib/validate.js";

const LIST_COLUMNS = `id, strategy_id, label, strategy_name, type, symbol, timeframe, params, bars, spread,
  risk_percent, initial_capital, split_ratio, status, error, stats, created_at, started_at, finished_at`;

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const backtests = await sql.query(`select ${LIST_COLUMNS} from backtests order by created_at desc limit 50`);
  return json({ backtests });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  const admin = await requireAdmin(context, sql);
  const b = await readJson(context.request);

  const strategy = await one(sql, `select st.*, s.symbol from strategies st join symbols s on s.id = st.symbol_id
                                   where st.id = $1`, [v.uuid(b.strategy_id, "Stratégie")]);
  if (!strategy) throw new HttpError(404, "Stratégie introuvable");

  let params = strategy.params;
  if (b.params !== undefined) {
    if (typeof b.params !== "object" || b.params === null || Array.isArray(b.params)) {
      throw new HttpError(400, "Paramètres JSON invalides");
    }
    params = checkStrategyParams(b.params);
  }

  // 3 backtests en attente maximum par administrateur (évite les doubles clics)
  const running = await one(sql, `select count(*)::int as n from backtests
                                  where created_by = $1 and status in ('pending', 'running')`, [admin.id]);
  if (running.n >= 3) throw new HttpError(429, "3 backtests sont déjà en cours : attends qu'ils se terminent");

  const split = b.split_ratio === undefined || Number(b.split_ratio) === 0 ? 0 : Number(b.split_ratio);
  if (split !== 0 && !(split >= 0.5 && split <= 0.9)) throw new HttpError(400, "Découpage : 0, ou entre 0.5 et 0.9");

  const row = await one(sql, `
    insert into backtests (strategy_id, created_by, label, strategy_name, type, symbol, timeframe, params,
                           bars, spread, risk_percent, initial_capital, split_ratio)
    values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13) returning id`, [
    strategy.id, admin.id, v.text(b.label, "Libellé", 80, { optional: true }),
    strategy.name, strategy.type, strategy.symbol, strategy.timeframe, JSON.stringify(params),
    b.bars === undefined ? 5000 : v.int(b.bars, "Nombre de bougies", 300, 50000),
    b.spread === undefined ? 0 : Math.max(0, Number(b.spread) || 0),
    b.risk_percent === undefined ? 1 : v.positiveNumber(b.risk_percent, "Risque par trade"),
    b.initial_capital === undefined ? 10000 : v.positiveNumber(b.initial_capital, "Capital de départ"),
    split,
  ]);
  await bumpConfigVersion(context.env); // le moteur le voit au prochain contrôle (≈ 20 s)
  return json({ id: row.id }, 201);
}
