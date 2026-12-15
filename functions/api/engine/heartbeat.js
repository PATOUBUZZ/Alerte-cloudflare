/* POST /api/engine/heartbeat — signe de vie du moteur (stocké dans KV) */
import { json, readJson } from "../../../lib/http.js";
import { setHeartbeat } from "../../../lib/kv.js";

export async function onRequestPost({ request, env }) {
  const info = await readJson(request, 2000);
  await setHeartbeat(env, info);
  return json({ ok: true });
}
