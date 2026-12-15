/* =====================================================================
   POST /api/test-notification — demande une notification de test.
   1 demande par minute maximum. Le moteur la voit grâce au changement
   de version KV et l'envoie sur tous les canaux activés.
   ===================================================================== */

import { HttpError, json } from "../../lib/http.js";
import { bumpConfigVersion } from "../../lib/kv.js";
import { requireUser } from "../../lib/session.js";

export async function onRequestPost(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const rows = await sql.query(`
    insert into test_requests (user_id)
    select $1 where not exists (
      select 1 from test_requests where user_id = $1 and created_at > now() - interval '1 minute')
    returning id`, [user.id]);
  if (!rows.length) throw new HttpError(429, "Un test par minute maximum");
  await bumpConfigVersion(context.env);
  return json({ ok: true }, 201);
}
