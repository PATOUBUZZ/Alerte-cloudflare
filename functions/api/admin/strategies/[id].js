/* /api/admin/strategies/:id — PATCH : modifier · DELETE : supprimer */
import { buildSet } from "../../../../lib/db.js";
import { HttpError, json, readJson } from "../../../../lib/http.js";
import { bumpConfigVersion } from "../../../../lib/kv.js";
import { requireAdmin } from "../../../../lib/session.js";
import { strategyFields } from "../../../../lib/strategies.js";
import { uuid } from "../../../../lib/validate.js";

const EDITABLE = ["name", "type", "symbol_id", "timeframe", "description", "params", "is_active"];

export async function onRequestPatch(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const fields = strategyFields(await readJson(context.request), true);
  const set = buildSet(fields, EDITABLE, 2);
  if (!set) throw new HttpError(400, "Aucune modification");
  const rows = await sql.query(`update strategies set ${set.clause} where id = $1 returning id`,
    [uuid(context.params.id), ...set.values]);
  if (!rows.length) throw new HttpError(404, "Stratégie introuvable");
  await bumpConfigVersion(context.env);
  return json({ ok: true });
}

export async function onRequestDelete(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const rows = await sql.query("delete from strategies where id = $1 returning id", [uuid(context.params.id)]);
  if (!rows.length) throw new HttpError(404, "Stratégie introuvable");
  await bumpConfigVersion(context.env);
  return json({ ok: true });
}
