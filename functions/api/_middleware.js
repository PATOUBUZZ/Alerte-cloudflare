/* =====================================================================
   functions/api/_middleware.js — Exécuté AVANT chaque route /api/*.
     • ouvre l'accès à Neon (context.data.sql) ;
     • protection CSRF : toute requête qui modifie des données doit porter
       l'en-tête "X-Requested-With: fetch". Un autre site ne peut pas
       l'ajouter sans autorisation CORS (que nous ne donnons jamais) ;
     • transforme toutes les erreurs en réponses JSON propres.
   ===================================================================== */

import { getSql } from "../../lib/db.js";
import { HttpError, json, pgErrorToHttp } from "../../lib/http.js";

const SAFE_METHODS = ["GET", "HEAD", "OPTIONS"];

export async function onRequest(context) {
  try {
    const { request } = context;
    const path = new URL(request.url).pathname;
    // Routes à jeton (moteur, réveil externe) : pas de cookie, donc pas de CSRF possible
    const isToken = path.startsWith("/api/engine/") || path.startsWith("/api/cron/");
    if (!SAFE_METHODS.includes(request.method) && !isToken &&
        request.headers.get("x-requested-with") !== "fetch") {
      throw new HttpError(403, "Requête refusée (CSRF)");
    }
    context.data.sql = getSql(context.env);
    return await context.next();
  } catch (err) {
    const httpErr = err instanceof HttpError ? err : pgErrorToHttp(err);
    if (httpErr) return json({ error: httpErr.message }, httpErr.status);
    console.error(err);
    return json({ error: "Erreur interne du serveur" }, 500);
  }
}
