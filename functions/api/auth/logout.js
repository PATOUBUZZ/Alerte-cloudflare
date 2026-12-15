/* POST /api/auth/logout — supprime le cookie de session */
import { json } from "../../../lib/http.js";
import { clearSessionCookie } from "../../../lib/session.js";

export async function onRequestPost() {
  return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
}
