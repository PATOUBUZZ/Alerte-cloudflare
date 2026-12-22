/* =====================================================================
   ui.js — Petites fonctions d'interface partagées.
   ===================================================================== */

/** Échappe le HTML : à utiliser pour TOUT texte venant de la base. */
export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

/** Message temporaire en bas de l'écran. type : "ok" | "err" | "" */
export function toast(message, type = "") {
  let box = document.getElementById("toast");
  if (!box) {
    box = document.createElement("div");
    box.id = "toast";
    document.body.appendChild(box);
  }
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

/** Désactive un bouton pendant une action asynchrone et affiche les erreurs. */
export async function withBusy(button, fn) {
  const label = button?.textContent;
  if (button) { button.disabled = true; button.textContent = "…"; }
  try {
    return await fn();
  } catch (err) {
    console.error(err);
    toast(err.message || String(err), "err");
  } finally {
    if (button) { button.disabled = false; button.textContent = label; }
  }
}

export function fmtDate(value) {
  if (!value) return "—";
  return new Date(value).toLocaleString("fr-FR", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

export function fmtPrice(value, decimals = 5) {
  if (value === null || value === undefined) return "—";
  return Number(value).toLocaleString("fr-FR", {
    minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  });
}

export const CONDITION_LABELS = {
  above: "Prix ≥ niveau",
  below: "Prix ≤ niveau",
  cross: "Touche le niveau",
};

export const KEY_STATUS = {
  unverified: ["En attente de vérification", "warn"],
  valid: ["Valide", "ok"],
  invalid: ["Invalide", "err"],
  quota_exceeded: ["Quota du jour atteint", "warn"],
};

/** Gestion simple d'onglets : boutons [data-tab] ↔ sections [data-panel]. */
export function setupTabs(root, onChange) {
  const buttons = root.querySelectorAll("[data-tab]");
  const show = (name) => {
    buttons.forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
    document.querySelectorAll("[data-panel]").forEach((p) => { p.hidden = p.dataset.panel !== name; });
    history.replaceState(null, "", `#${name}`);
    onChange?.(name);
  };
  buttons.forEach((b) => b.addEventListener("click", () => show(b.dataset.tab)));
  const initial = location.hash.slice(1);
  show([...buttons].some((b) => b.dataset.tab === initial) ? initial : buttons[0].dataset.tab);
}
