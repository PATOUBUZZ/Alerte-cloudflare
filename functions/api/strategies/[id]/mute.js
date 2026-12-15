/* =====================================================================
   /api/strategies/:id/mute — PUT : couper une stratégie, DELETE : la réactiver
   ===================================================================== */

import { HttpError, json } from "../../../../lib/http.js";
import { bumpConfigVersion } from "../../../../lib/kv.js";
import { hasStrategyAccess, requireUser } from "../../../../lib/session.js";
import { uuid } from "../../../../lib/validate.js";

async function guard(context) {
  const user = await requireUser(context, context.data.sql);
  if (!hasStrategyAccess(user)) throw new HttpError(403, "Accès aux stratégies non accordé");
  return { user, id: uuid(context.params.id) };
}

export async function onRequestPut(context) {
  const { user, id } = await guard(context);
  await context.data.sql.query(
    "insert into strategy_mutes (user_id, strategy_id) values ($1, $2) on conflict do nothing", [user.id, id]);
  await bumpConfigVersion(context.env);
  return json({ muted: true });
}

export async function onRequestDelete(context) {
  const { user, id } = await guard(context);
  await context.data.sql.query("delete from strategy_mutes where user_id = $1 and strategy_id = $2", [user.id, id]);
  await bumpConfigVersion(context.env);
  return json({ muted: false });
}
