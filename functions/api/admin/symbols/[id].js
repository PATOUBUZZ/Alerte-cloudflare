/* PATCH /api/admin/symbols/:id — activer / désactiver, renommer, décimales */
import { buildSet } from "../../../../lib/db.js";
import { HttpError, json, readJson } from "../../../../lib/http.js";
import { bumpConfigVersion } from "../../../../lib/kv.js";
import { requireAdmin } from "../../../../lib/session.js";
import * as v from "../../../../lib/validate.js";

export async function onRequestPatch(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const fields = v.pick(await readJson(context.request), {
    is_active: (x) => v.bool(x, "Actif"),
    display_name: (x) => v.text(x, "Nom affiché", 60),
    price_decimals: (x) => v.int(x, "Décimales", 0, 10),
  });
  const set = buildSet(fields, ["is_active", "display_name", "price_decimals"], 2);
  if (!set) throw new HttpError(400, "Aucune modification");
  const rows = await sql.query(`update symbols set ${set.clause} where id = $1 returning id`,
    [v.int(context.params.id, "id", 1, 1e9), ...set.values]);
  if (!rows.length) throw new HttpError(404, "Symbole introuvable");
  await bumpConfigVersion(context.env);
  return json({ ok: true });
}
