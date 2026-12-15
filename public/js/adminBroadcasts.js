/* =====================================================================
   adminBroadcasts.js — Onglet admin « 📣 Notifications ».

   L'administrateur écrit un message et choisit :
     • les destinataires : tous / abonnés aux stratégies / un utilisateur
     • les canaux : Telegram, notification du téléphone, webhook
   Le message arrive tout de suite dans la messagerie du site (✉️) ;
   le moteur envoie les canaux externes en ≈ 20 s (respect des réglages
   de chaque utilisateur). L'historique montre le résultat de chaque envoi.
   ===================================================================== */

import { get, post } from "./api.js";
import { esc, fmtDate, toast, withBusy } from "./ui.js";

const STATUS = {
  pending: ["En attente du moteur", "warn"], sending: ["Envoi en cours", "warn"],
  sent: ["Envoyé", "ok"], error: ["Erreur", "err"],
};
const TARGETS = { all: "Tous", subscribers: "Abonnés stratégies", user: "Un utilisateur" };

const isSubscriber = (u) => u.role === "admin" ||
  (u.strategy_access && (!u.strategy_access_until || new Date(u.strategy_access_until) > new Date()));

/**
 * @param {HTMLElement} el
 * @param {string|null} preselectUserId  utilisateur choisi depuis l'onglet Utilisateurs (✉️)
 */
export async function renderBroadcasts(el, preselectUserId = null) {
  const [{ users }, { broadcasts }] = await Promise.all([get("/admin/users"), get("/admin/broadcasts")]);
  const active = users.filter((u) => u.is_active);
  const counts = { all: active.length, subscribers: active.filter(isSubscriber).length, user: 1 };

  el.innerHTML = `
    <div class="card">
      <h2>📣 Envoyer une notification</h2>
      <form id="b-form" class="grid">
        <div class="grid grid-2">
          <div><label>Destinataires</label>
            <select name="target">
              ${Object.entries(TARGETS).map(([k, v]) => `<option value="${k}" ${preselectUserId && k === "user" ? "selected" : ""}>${v}${k !== "user" ? ` (${counts[k]})` : ""}</option>`).join("")}
            </select></div>
          <div id="b-user-wrap" ${preselectUserId ? "" : "hidden"}><label>Utilisateur</label>
            <input id="b-user-search" placeholder="Filtrer par e-mail…" style="margin-bottom:.35rem">
            <select name="user_id">
              ${active.map((u) => `<option value="${u.id}" data-email="${esc(u.email.toLowerCase())}" ${u.id === preselectUserId ? "selected" : ""}>${esc(u.full_name ? `${u.full_name} — ${u.email}` : u.email)}${u.telegram_linked ? " 📨" : ""}</option>`).join("")}
            </select></div>
        </div>
        <div><label>Titre <small class="muted" id="t-count">0/80</small></label>
          <input name="title" maxlength="80" required placeholder="Ex. Maintenance ce soir"></div>
        <div><label>Message <small class="muted" id="m-count">0/1000</small></label>
          <textarea name="message" maxlength="1000" required rows="5"
            placeholder="Ex. Le moteur sera arrêté de 22 h à 22 h 30 (UTC+1)."></textarea></div>
        <div><label>Canaux</label>
          <div class="row">
            <label class="check"><input type="checkbox" name="telegram" checked> 📨 Telegram</label>
            <label class="check"><input type="checkbox" name="webpush" checked> 📱 Téléphone (push)</label>
            <label class="check"><input type="checkbox" name="webhook"> 🔗 Webhook</label>
          </div>
          <small class="muted">Toujours déposé dans la messagerie ✉️ du site. Un utilisateur qui a désactivé
            un canal ne le reçoit pas sur ce canal.</small></div>
        <div><label>Aperçu</label><div class="preview-box" id="b-preview"></div></div>
        <div><button class="btn btn-primary" type="submit">Envoyer</button></div>
      </form>
    </div>

    <div class="card">
      <div class="row"><h2>Historique</h2><span class="spacer"></span>
        <button class="btn btn-sm" id="b-refresh">Actualiser</button></div>
      ${broadcasts.length ? `<div class="table-wrap"><table>
        <tr><th>Date</th><th>Message</th><th>Cible</th><th>Canaux</th><th>Statut</th><th>Résultat</th></tr>
        ${broadcasts.map((b) => {
          const [label, cls] = STATUS[b.status] || [b.status, ""];
          const ch = b.channels || {};
          return `<tr>
            <td>${fmtDate(b.created_at)}<br><small>${esc(b.author_email || "")}</small></td>
            <td><b>${esc(b.title)}</b><br><small>${esc(b.message.slice(0, 120))}${b.message.length > 120 ? "…" : ""}</small></td>
            <td>${TARGETS[b.target]}${b.target_email ? `<br><small>${esc(b.target_email)}</small>` : ""}</td>
            <td>✉️${ch.telegram ? " 📨" : ""}${ch.webpush ? " 📱" : ""}${ch.webhook ? " 🔗" : ""}</td>
            <td><span class="badge ${cls}">${label}</span></td>
            <td class="num">${b.recipients} dest.${b.status === "sent" && (ch.telegram || ch.webpush || ch.webhook)
              ? `<br><small>${b.sent_count} envoi(s)${b.failed_count ? `, <span style="color:var(--sell)">${b.failed_count} échec(s)</span>` : ""}</small>` : ""}
              ${b.error && b.status === "error" ? `<br><small style="color:var(--sell)">${esc(b.error)}</small>` : ""}</td>
          </tr>`;
        }).join("")}
      </table></div>` : '<div class="empty">Aucun envoi pour le moment.</div>'}
    </div>`;

  const form = el.querySelector("#b-form");
  const userWrap = el.querySelector("#b-user-wrap");
  const preview = el.querySelector("#b-preview");

  const update = () => {
    const f = new FormData(form);
    userWrap.hidden = f.get("target") !== "user";
    el.querySelector("#t-count").textContent = `${(f.get("title") || "").length}/80`;
    el.querySelector("#m-count").textContent = `${(f.get("message") || "").length}/1000`;
    preview.innerHTML = `<b>📣 ${esc(f.get("title") || "Titre")}</b>\n${esc(f.get("message") || "Message…")}`;
  };
  form.addEventListener("input", update);
  update();

  el.querySelector("#b-user-search").addEventListener("input", (e) => {
    const term = e.target.value.toLowerCase();
    const select = form.elements.user_id;
    [...select.options].forEach((o) => { o.hidden = !o.dataset.email.includes(term); });
    const first = [...select.options].find((o) => !o.hidden);
    if (first && select.selectedOptions[0]?.hidden) select.value = first.value;
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const target = f.get("target");
    const channels = { telegram: f.get("telegram") === "on", webpush: f.get("webpush") === "on", webhook: f.get("webhook") === "on" };
    const who = target === "user"
      ? form.elements.user_id.selectedOptions[0]?.textContent
      : `${counts[target]} utilisateur(s) (${TARGETS[target]})`;
    if (!confirm(`Envoyer « ${f.get("title")} » à ${who} ?`)) return;

    withBusy(e.submitter, async () => {
      const { recipients } = await post("/admin/broadcasts", {
        title: f.get("title").trim(), message: f.get("message").trim(), target,
        user_id: target === "user" ? f.get("user_id") : undefined, channels,
      });
      const external = channels.telegram || channels.webpush || channels.webhook;
      toast(`Message déposé pour ${recipients} destinataire(s)${external ? " — Telegram/téléphone en cours d'envoi par le moteur" : ""}`, "ok");
      await renderBroadcasts(el);
      // Le moteur met à jour le statut en ≈ 20-40 s : on rafraîchit une fois
      if (external) setTimeout(() => { if (!el.hidden) renderBroadcasts(el).catch(() => {}); }, 40000);
    });
  });

  el.querySelector("#b-refresh").addEventListener("click", () => renderBroadcasts(el));
}
