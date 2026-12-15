/* /api/admin/backtests/:id — GET : résultat complet · DELETE : suppression */
import { one } from "../../../../lib/db.js";
import { HttpError, json } from "../../../../lib/http.js";
import { requireAdmin } from "../../../../lib/session.js";
import { uuid } from "../../../../lib/validate.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const backtest = await one(sql, "select * from backtests where id = $1", [uuid(context.params.id)]);
  if (!backtest) throw new HttpError(404, "Backtest introuvable");
  return json({ backtest });
}

export async function onRequestDelete(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const rows = await sql.query("delete from backtests where id = $1 returning id", [uuid(context.params.id)]);
  if (!rows.length) throw new HttpError(404, "Backtest introuvable");
  return json({ ok: true });
}
