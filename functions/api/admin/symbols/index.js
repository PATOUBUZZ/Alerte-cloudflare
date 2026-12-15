/* /api/admin/symbols — GET : tous les symboles · POST : ajout */
import { one } from "../../../../lib/db.js";
import { HttpError, json, readJson } from "../../../../lib/http.js";
import { bumpConfigVersion } from "../../../../lib/kv.js";
import { requireAdmin } from "../../../../lib/session.js";
import * as v from "../../../../lib/validate.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  return json({ symbols: await sql.query("select * from symbols order by market, symbol") });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const b = await readJson(context.request);
  const symbol = v.text(b.symbol, "Symbole", 20).toUpperCase();
  if (!/^[A-Z0-9./:-]+$/.test(symbol)) throw new HttpError(400, "Symbole invalide (ex. EUR/USD)");
  const row = await one(sql, `insert into symbols (symbol, display_name, market, price_decimals)
                              values ($1, $2, $3, $4) returning id`, [
    symbol, v.text(b.display_name, "Nom affiché", 60), v.oneOf(b.market, "Marché", v.MARKETS),
    b.price_decimals === undefined ? 5 : v.int(b.price_decimals, "Décimales", 0, 10)]);
  await bumpConfigVersion(context.env);
  return json({ id: row.id }, 201);
}
