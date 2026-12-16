/* /api/admin/abonnement/promos — GET (liste) · POST (nouveau code) */
import { one } from "../../../../../lib/db.js";
import { json, readJson } from "../../../../../lib/http.js";
import { requireAdmin } from "../../../../../lib/session.js";
import { validerPromo } from "../../../../../lib/abonnementAdmin.js";

export async function onRequestGet(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  return json({ promos: await sql.query("select * from codes_promo order by created_at desc") });
}

export async function onRequestPost(context) {
  const { sql } = context.data;
  await requireAdmin(context, sql);
  const c = validerPromo(await readJson(context.request), true);
  const promo = await one(sql, `
    insert into codes_promo (code, type, valeur, plan_ids, utilisations_max, expire_le, actif)
    values ($1, $2, $3, $4, $5, $6, $7) returning *`,
  [c.code, c.type, c.valeur, c.plan_ids ?? null, c.utilisations_max ?? null, c.expire_le ?? null, c.actif ?? true]);
  return json({ promo }, 201);
}
