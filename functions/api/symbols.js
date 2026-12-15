/* GET /api/symbols — instruments actifs */
import { json } from "../../lib/http.js";
import { requireUser } from "../../lib/session.js";

export async function onRequestGet(context) {
  await requireUser(context, context.data.sql);
  const rows = await context.data.sql.query(
    "select id, symbol, market, display_name, price_decimals from symbols where is_active order by market, symbol");
  return json({ symbols: rows });
}
