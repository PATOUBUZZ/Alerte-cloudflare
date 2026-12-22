/* =====================================================================
   guard.js — Protection des pages.
   requireUser()  : redirige vers la connexion si personne n'est connecté
   requireAdmin() : redirige vers l'espace utilisateur si pas administrateur
   (La vraie sécurité est dans l'API : ceci n'est que du confort.)
   ===================================================================== */

import { ApiError, get } from "./api.js";

export async function loadProfile() {
  try {
    return (await get("/me")).profile;
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return null;
    throw err;
  }
}

export async function requireUser() {
  const profile = await loadProfile();
  if (!profile) {
    location.replace("index.html");
    return null;
  }
  return profile;
}

export async function requireAdmin() {
  const profile = await requireUser();
  if (profile && profile.role !== "admin") {
    location.replace("app.html");
    return null;
  }
  return profile;
}

/** Calculé par l'API (admin, ou accès accordé et non expiré). */
export function hasStrategyAccess(profile) {
  return !!profile?.has_strategy_access;
}
