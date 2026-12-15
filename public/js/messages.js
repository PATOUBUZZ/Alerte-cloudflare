/* =====================================================================
   messages.js — Messagerie interne (onglet ✉️ Messages + cloche 🔔).

   Les messages envoyés par l'administrateur arrivent ici immédiatement,
   même si le moteur est arrêté (Telegram / téléphone suivent via le
   moteur). La cloche affiche le nombre de messages non lus.
   ===================================================================== */

import { get, post } from "./api.js";
import { esc, fmtDate, toast, withBusy } from "./ui.js";

/** Met à jour le compteur de la cloche. */
export async function refreshBell() {
  const badge = document.querySelector("#bell .count");
  if (!badge) return;
  try {
    const { unread } = await get("/messages");
    badge.textContent = unread > 99 ? "99+" : String(unread);
    badge.hidden = !unread;
  } catch { /* table pas encore créée ou hors ligne : la cloche reste vide */ }
}

export async function renderMessages(container) {
  const { messages, unread } = await get("/messages");

  container.innerHTML = `
    <div class="card">
      <div class="row"><h2>✉️ Messages</h2><span class="spacer"></span>
        ${unread ? '<button class="btn btn-sm" id="read-all">Tout marquer comme lu</button>' : ""}</div>
      <p class="muted">Informations envoyées par l'administrateur. Elles arrivent aussi sur Telegram et sur ton
        téléphone si ces canaux sont activés (onglet Notifications).</p>
      ${messages.length ? messages.map((m) => `
        <div class="msg ${m.read_at ? "" : "unread"}" data-id="${m.id}">
          <div class="row"><span class="msg-title">${esc(m.title)}</span><span class="spacer"></span>
            <small class="muted">${fmtDate(m.created_at)}</small></div>
          <div class="msg-body">${esc(m.body)}</div>
        </div>`).join("") : '<div class="empty">Aucun message pour le moment.</div>'}
    </div>`;

  // Ouvrir l'onglet = lire les messages affichés
  const ids = messages.filter((m) => !m.read_at).map((m) => m.id);
  if (ids.length) {
    post("/messages/read", { ids }).then(refreshBell).catch(() => {});
  }
  const readAll = container.querySelector("#read-all");
  readAll?.addEventListener("click", () => withBusy(readAll, async () => {
    await post("/messages/read", { all: true });
    toast("Messages lus", "ok");
    await refreshBell();
    container.querySelectorAll(".msg.unread").forEach((el) => el.classList.remove("unread"));
    readAll.hidden = true;
  }));
}
