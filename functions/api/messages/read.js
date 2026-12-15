/* POST /api/messages/read  { ids: [..] } ou { all: true } — marque comme lu */
import { HttpError, json, readJson } from "../../../lib/http.js";
import { requireUser } from "../../../lib/session.js";

export async function onRequestPost(context) {
  const { sql } = context.data;
  const user = await requireUser(context, sql);
  const b = await readJson(context.request);
  if (b.all === true) {
    await sql.query("update user_notifications set read_at = now() where user_id = $1 and read_at is null", [user.id]);
  } else {
    const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 200) : [];
    if (!ids.length) throw new HttpError(400, "ids attendus");
    await sql.query("update user_notifications set read_at = now() where user_id = $1 and id = any($2::bigint[]) and read_at is null",
      [user.id, ids]);
  }
  return json({ ok: true });
}
