/* =====================================================================
   notifications.js — Réglage des canaux qui atteignent le téléphone.

   Telegram  : liaison en 1 clic (lien /start) OU saisie du Chat ID
               confirmée par un code envoyé par le bot
   Webhook   : URL au choix (ntfy.sh, Discord, n8n…) appelée par le moteur
   Web Push  : abonnement du navigateur via le service worker (sw.js)

   Dans les 3 cas, c'est le MOTEUR (serveur) qui envoie : la page n'a pas
   besoin d'être ouverte, ni même Chrome.
   ===================================================================== */

import { CONFIG } from "./config.js";
import { del, get, patch, post } from "./api.js";
import { esc, fmtDate, toast, withBusy } from "./ui.js";

// ---------------------------------------------------------------------
// Web Push : outils
// ---------------------------------------------------------------------
function urlBase64ToUint8Array(base64) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;

async function subscribePush() {
  if (!pushSupported()) throw new Error("Ce navigateur ne gère pas les notifications push.");
  if (isIos() && !isStandalone()) {
    throw new Error("Sur iPhone : Partager → « Sur l'écran d'accueil », puis ouvre l'app depuis l'icône.");
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Permission refusée dans le navigateur.");

  const reg = await navigator.serviceWorker.register("sw.js");
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(CONFIG.VAPID_PUBLIC_KEY),
  });
  const json = sub.toJSON();
  await post("/push", { endpoint: json.endpoint, keys: json.keys });
}

// ---------------------------------------------------------------------
// Liaison Telegram par Chat ID : état de la vérification
// ---------------------------------------------------------------------
function tgVerifyBlock(profile) {
  const st = profile.telegram_verify_status;
  if (!st) return "";
  const status = {
    pending: '<span class="badge warn">Envoi du code en cours…</span> <small class="muted">(le moteur doit être démarré)</small>',
    sent: '<span class="badge ok">Code envoyé sur Telegram</span>',
    error: `<span class="badge err">Échec</span> <small>${esc(profile.telegram_verify_error || "")}</small>`,
  }[st] || "";
  return `<div style="margin-top:.6rem">${status}
    <form id="tg-code-form" class="row" style="margin-top:.5rem">
      <input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="Code à 6 chiffres"
             style="flex:1;min-width:140px" required>
      <button class="btn btn-primary" type="submit">Confirmer</button>
    </form></div>`;
}

// ---------------------------------------------------------------------
// Rendu
// ---------------------------------------------------------------------
export async function renderNotifications(container) {
  // Profil frais (la liaison Telegram peut avoir changé entre-temps)
  const [{ profile }, { devices }, { log: recent }] = await Promise.all([
    get("/me"), get("/push"), get("/notification-log"),
  ]);

  const tgLinked = profile.telegram_linked;

  container.innerHTML = `
    <div class="card">
      <div class="row"><h2>📨 Telegram</h2><span class="spacer"></span>
        <span class="badge ${tgLinked ? "ok" : "warn"}">${tgLinked ? "Lié" : "Non lié"}</span></div>
      <p class="muted">Le plus fiable : l'application Telegram reçoit les alertes même téléphone verrouillé.</p>
      <div class="row">
        <label class="check"><input type="checkbox" id="n-telegram" ${profile.notify_telegram ? "checked" : ""}> Activé</label>
        <span class="spacer"></span>
        <button class="btn" id="tg-link">${tgLinked ? "Relier un autre compte" : "Lier Telegram"}</button>
        ${tgLinked ? '<button class="btn btn-danger" id="tg-unlink">Délier</button>' : ""}
      </div>
      ${tgLinked && profile.telegram_chat_hint ? `<p class="muted" style="margin-bottom:0">Chat ID lié : <code>${esc(profile.telegram_chat_hint)}</code></p>` : ""}

      <details id="tg-manual" style="margin-top:.75rem" ${profile.telegram_verify_status ? "open" : ""}>
        <summary class="muted" style="cursor:pointer">Ou saisir mon Chat ID manuellement</summary>
        <ol class="muted" style="padding-left:1.2rem">
          <li>Ouvre le bot <b>@${esc(CONFIG.TELEGRAM_BOT_USERNAME)}</b>, appuie sur « Démarrer » puis envoie <code>/id</code>.</li>
          <li>Colle ici le nombre affiché : le bot t'envoie un code à 6 chiffres (≈ 20 s).</li>
          <li>Recopie ce code pour confirmer que ce chat t'appartient.</li>
        </ol>
        <form id="tg-chat-form" class="row">
          <input name="chat_id" inputmode="numeric" pattern="[0-9]{5,15}" placeholder="Chat ID (ex. 123456789)"
                 value="${esc(profile.telegram_verify_chat || "")}" style="flex:1;min-width:160px" required>
          <button class="btn" type="submit">Recevoir le code</button>
        </form>
        ${tgVerifyBlock(profile)}
      </details>
    </div>

    <div class="card">
      <h2>🔗 Webhook</h2>
      <p class="muted">Astuce gratuite : installe l'application <b>ntfy</b> (Android/iOS), abonne-toi à un sujet
        secret (ex. <code>alertes-k7x9q2</code>) et colle <code>https://ntfy.sh/alertes-k7x9q2</code> ci-dessous.</p>
      <form id="wh-form" class="grid grid-2">
        <div><label>URL (https)</label>
          <input name="url" type="url" placeholder="https://ntfy.sh/mon-sujet-secret" value="${esc(profile.webhook_url || "")}"></div>
        <div><label>Format</label>
          <select name="format">
            ${["json", "ntfy", "discord"].map((f) =>
              `<option value="${f}" ${profile.webhook_format === f ? "selected" : ""}>${
                { json: "JSON (n8n, Make, serveur…)", ntfy: "ntfy.sh", discord: "Discord" }[f]}</option>`).join("")}
          </select></div>
        <label class="check"><input type="checkbox" name="enabled" ${profile.notify_webhook ? "checked" : ""}> Activé</label>
        <div><button class="btn btn-primary btn-block" type="submit">Enregistrer</button></div>
      </form>
    </div>

    <div class="card">
      <div class="row"><h2>📱 Notifications du navigateur</h2><span class="spacer"></span>
        <span class="badge ${devices.length ? "ok" : ""}">${devices.length} appareil(s)</span></div>
      <p class="muted">Sur Android, elles arrivent même Chrome fermé. Sur iPhone (iOS 16.4+),
        ajoute d'abord le site à l'écran d'accueil.</p>
      <div class="row">
        <label class="check"><input type="checkbox" id="n-webpush" ${profile.notify_webpush ? "checked" : ""}> Activé</label>
        <span class="spacer"></span>
        <button class="btn" id="push-sub">Activer sur cet appareil</button>
      </div>
      ${devices.map((d) => `<div class="list-item" data-dev="${d.id}">
        <div class="main"><div class="sub">${esc((d.user_agent || "Appareil").slice(0, 80))} · ${fmtDate(d.created_at)}</div></div>
        <button class="btn btn-sm btn-danger" data-action="rm-dev">Retirer</button></div>`).join("")}
    </div>

    <div class="card">
      <div class="row"><h2>Tester</h2><span class="spacer"></span>
        <button class="btn btn-primary" id="send-test">Envoyer une notification de test</button></div>
      <p class="muted">Le test part sur tous les canaux activés, en moins d'une minute.</p>
      ${recent.length ? `<div class="table-wrap"><table><tr><th>Date</th><th>Canal</th><th>Résultat</th></tr>
        ${recent.map((r) => `<tr><td>${fmtDate(r.created_at)}</td><td>${r.channel}</td>
          <td>${r.success ? '<span class="badge ok">OK</span>' : `<span class="badge err" title="${esc(r.error)}">Échec</span> <small>${esc((r.error || "").slice(0, 60))}</small>`}</td></tr>`).join("")}
      </table></div>` : ""}
    </div>`;

  const save = async (fields, msg = "Enregistré") => {
    await patch("/settings", fields);
    toast(msg, "ok");
  };
  const rerender = () => renderNotifications(container);

  // --- Telegram -------------------------------------------------------
  container.querySelector("#n-telegram").addEventListener("change", (e) =>
    save({ notify_telegram: e.target.checked }).catch((err) => toast(err.message, "err")));

  container.querySelector("#tg-link").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    const { code } = await post("/telegram/link");
    // Ouvre Telegram : il suffit d'appuyer sur "Démarrer"
    window.open(`https://t.me/${CONFIG.TELEGRAM_BOT_USERNAME}?start=${code}`, "_blank");
    toast("Appuie sur « Démarrer » dans Telegram, puis reviens ici.", "ok");
    setTimeout(rerender, 15000);
  }));

  container.querySelector("#tg-unlink")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    await save({ telegram_unlink: true }, "Telegram délié");
    await rerender();
  }));

  // Liaison manuelle : 1) demande du code  2) confirmation
  container.querySelector("#tg-chat-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const chat_id = new FormData(e.target).get("chat_id").trim();
    withBusy(e.submitter, async () => {
      await post("/telegram/verify", { chat_id });
      toast("Code demandé : regarde Telegram dans quelques secondes.", "ok");
      await rerender();
      // Rafraîchit l'état (envoyé / échec) sans recharger la page
      setTimeout(() => { if (container.isConnected && !container.hidden) rerender(); }, 25000);
    });
  });
  container.querySelector("#tg-code-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const code = new FormData(e.target).get("code").trim();
    withBusy(e.submitter, async () => {
      await post("/telegram/confirm", { code });
      toast("Telegram lié ✅", "ok");
      await rerender();
    });
  });

  // --- Webhook --------------------------------------------------------
  container.querySelector("#wh-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const url = (f.get("url") || "").trim();
    withBusy(e.submitter, async () => {
      if (url && !url.startsWith("https://")) throw new Error("L'URL doit commencer par https://");
      await save({ webhook_url: url || null, webhook_format: f.get("format"),
                   notify_webhook: f.get("enabled") === "on" && !!url });
    });
  });

  // --- Web Push -------------------------------------------------------
  container.querySelector("#n-webpush").addEventListener("change", (e) =>
    save({ notify_webpush: e.target.checked }).catch((err) => toast(err.message, "err")));

  container.querySelector("#push-sub").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    await subscribePush();
    toast("Notifications activées sur cet appareil", "ok");
    await rerender();
  }));

  container.querySelectorAll('[data-action="rm-dev"]').forEach((btn) =>
    btn.addEventListener("click", () => withBusy(btn, async () => {
      await del(`/push/${btn.closest("[data-dev]").dataset.dev}`);
      await rerender();
    })));

  // --- Test -----------------------------------------------------------
  container.querySelector("#send-test").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
    await post("/test-notification");
    toast("Test demandé : il arrive en général en moins d'une minute.", "ok");
  }));
}
