/* =====================================================================
   marketTicker.js — Bandeau défilant des marchés (widget TradingView
   « Ticker Tape »), sous les onglets de navigation.

   • S'active tout seul sur les pages qui contiennent <div id="market-ticker">.
   • Se charge seulement quand le bandeau devient visible (après connexion).
   • Bouton ▾ / ▸ pour le replier ; le choix est mémorisé dans le navigateur.
   ===================================================================== */
import { tickerConfig } from "./marketSymbols.js";
import { mountWidget } from "./tvWidget.js";

const KEY = "ma_ticker";
const isOff = () => { try { return localStorage.getItem(KEY) === "off"; } catch { return false; } };
const remember = (off) => { try { localStorage.setItem(KEY, off ? "off" : "on"); } catch { /* navigation privée */ } };

export function initMarketTicker(bar = document.getElementById("market-ticker")) {
  if (!bar || bar.dataset.ready) return;
  bar.dataset.ready = "1";
  bar.innerHTML = `<div class="mt-body"></div>
    <button type="button" class="mt-toggle" aria-expanded="true"></button>`;
  const body = bar.querySelector(".mt-body");
  const toggle = bar.querySelector(".mt-toggle");
  let mounted = false;

  const mount = () => {
    if (mounted || bar.classList.contains("is-collapsed")) return;
    mounted = true;
    mountWidget(body, "ticker-tape", tickerConfig());
  };
  const paint = () => {
    const off = bar.classList.contains("is-collapsed");
    toggle.setAttribute("aria-expanded", String(!off));
    toggle.textContent = off ? "Marchés ▸" : "▾";
    toggle.title = off ? "Afficher le bandeau des marchés" : "Masquer le bandeau des marchés";
    toggle.setAttribute("aria-label", toggle.title);
  };

  bar.classList.toggle("is-collapsed", isOff());
  paint();
  toggle.addEventListener("click", () => {
    bar.classList.toggle("is-collapsed");
    remember(bar.classList.contains("is-collapsed"));
    paint();
    mount();
  });

  bar.hidden = false;
  // Le bandeau est dans #app, masqué jusqu'à la connexion : on charge à l'apparition.
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); mount(); }
    });
    io.observe(bar);
  } else {
    mount();
  }
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => initMarketTicker());
else initMarketTicker();
