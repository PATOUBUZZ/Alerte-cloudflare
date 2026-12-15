/* GET /api/engine/version — numéro de version de la configuration (KV) */
import { json } from "../../../lib/http.js";
import { getConfigVersion } from "../../../lib/kv.js";

export async function onRequestGet({ env }) {
  return json({ version: await getConfigVersion(env) });
}
