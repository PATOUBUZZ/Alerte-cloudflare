/* =====================================================================
   theme.js — Sélecteur de thème (Bleu & Vert / Classique).

   • Le thème est appliqué AVANT l'affichage par un petit script placé
     dans le <head> de chaque page (pas de flash de couleur).
   • Le choix est mémorisé dans le navigateur (localStorage) et, si
     l'utilisateur est connecté, dans son profil (retrouvé sur un autre
     appareil).
   ===================================================================== */

export const THEMES = {
  "bleu-vert": { label: "Bleu & Vert", icon: "🌊" },
  classique: { label: "Classique", icon: "🌗" },
};
const KEY = "ma_theme";

export function currentTheme() {
  return document.documentElement.dataset.theme === "classique" ? "classique" : "bleu-vert";
}

/** Applique un thème (et le mémorise dans le navigateur). */
export function applyTheme(theme) {
  const t = THEMES[theme] ? theme : "bleu-vert";
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem(KEY, t); } catch { /* navigation privée : sans importance */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = t === "classique" ? "#0b0f17" : "#0a1a33";
  document.querySelectorAll("[data-theme-btn]").forEach(renderButton);
  return t;
}

function renderButton(btn) {
  // Le bouton propose le thème "suivant"
  const next = currentTheme() === "classique" ? "bleu-vert" : "classique";
  btn.innerHTML = `${THEMES[next].icon} <span class="label">${THEMES[next].label}</span>`;
  btn.title = `Passer au thème ${THEMES[next].label}`;
}

/**
 * Branche un bouton de bascule.
 * onSave(theme) : enregistre le choix dans le profil (facultatif).
 */
export function mountThemeButton(btn, onSave) {
  if (!btn) return;
  btn.dataset.themeBtn = "";
  renderButton(btn);
  btn.addEventListener("click", async () => {
    const t = applyTheme(currentTheme() === "classique" ? "bleu-vert" : "classique");
    if (onSave) {
      try { await onSave(t); } catch { /* le choix reste mémorisé dans le navigateur */ }
    }
  });
}

/** Synchronise avec le thème enregistré dans le profil (autre appareil). */
export function syncFromProfile(profile) {
  if (profile?.theme && profile.theme !== currentTheme()) applyTheme(profile.theme);
}
