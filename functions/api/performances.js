/* GET /api/performances — résultats réels des signaux envoyés (page publique) */
import { json } from "../../lib/http.js";
import { statistiques } from "../../lib/performances.js";

export async function onRequestGet(context) {
  const stats = await statistiques(context.data.sql);
  return json(stats, 200, { "cache-control": "public, max-age=300" });
}
