/* =====================================================================
   auth.js — Connexion "Se connecter avec Google" (sans mot de passe).

   1. La bibliothèque Google Identity Services affiche le bouton.
   2. Google renvoie un ID token signé (JWT) au navigateur.
   3. On l'envoie à /api/auth/google, qui le VÉRIFIE côté serveur, crée le
      profil si besoin et pose un cookie de session HttpOnly.
   ===================================================================== */

import { CONFIG } from "./config.js";
import { post } from "./api.js";

const GIS_URL = "https://accounts.google.com/gsi/client";

function loadGoogleScript() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve();
    const s = document.createElement("script");
    s.src = GIS_URL;
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error("Impossible de charger Google"));
    document.head.appendChild(s);
  });
}

/**
 * Affiche le bouton Google dans `container`.
 * onSuccess(profile) est appelé une fois la session créée.
 */
export async function renderGoogleButton(container, onSuccess, onError) {
  await loadGoogleScript();
  google.accounts.id.initialize({
    client_id: CONFIG.GOOGLE_CLIENT_ID,
    ux_mode: "popup",
    auto_select: false,
    callback: async ({ credential }) => {
      try {
        const { profile } = await post("/auth/google", { credential });
        onSuccess(profile);
      } catch (err) {
        onError?.(err);
      }
    },
  });
  google.accounts.id.renderButton(container, {
    theme: "filled_blue", size: "large", shape: "pill", text: "continue_with", locale: "fr",
    width: Math.min(container.clientWidth || 320, 400),
  });
}

export async function signOut() {
  try { await post("/auth/logout"); } finally {
    window.google?.accounts?.id?.disableAutoSelect?.();
    location.href = "index.html";
  }
}
