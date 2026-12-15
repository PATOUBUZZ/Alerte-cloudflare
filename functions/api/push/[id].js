/* DELETE /api/push/:id — retire un appareil */
import { HttpError, json } from "../../../lib/http.js";
import { bumpConfigVersion } from "../../../lib/kv.js";
import { requireUser } from "../../../lib/session.js";
import { uuid } from "../../../lib/validate.js";

export async function onRequestDelete(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const rows = await sql.query("delete from push_subscriptions where id = $1 and user_id = $2 returning id",
    [uuid(context.params.id), user.id]);
  if (!rows.length) throw new HttpError(404, "Appareil introuvable");
  await bumpConfigVersion(context.env);
  return json({ ok: true });
}
