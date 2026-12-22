/* =====================================================================
   strategyDefaults.js — Paramètres par défaut des stratégies.
   Identiques à engine/strategies/confluence.py, divergence.py et ipa.py.
   ===================================================================== */

export const DEFAULT_PARAMS = {
  confluence: {
    ma_type: "ema", ma_fast: 20, ma_slow: 50,
    rsi_period: 14, rsi_buy_min: 50, rsi_buy_max: 70, rsi_sell_min: 30, rsi_sell_max: 50,
    atr_period: 14, atr_ma_period: 50, atr_min_ratio: 1.0,
    sl_atr_mult: 1.5, tp_atr_mult: 3.0, cooldown_bars: 5,
    // Filtres anti-retournement (0 / false = désactivé)
    adx_period: 14, adx_min: 0, min_ma_gap_atr: 0, slope_bars: 0, exit_on_cross: false,
    // Filtres horaires en UTC (listes vides = désactivé), ex. ["vendredi"], ["23:00-05:00"]
    excluded_days: [], excluded_hours: [],
    // Filtres v3 (désactivés par défaut) : tendance de l'unité de temps supérieure
    // et limite de signaux perdants par jour
    htf_filter: false, htf_timeframe: "1h", htf_ma_type: "ema", htf_ma_period: 200, max_losses_per_day: 0,
    // Options v4 (0 / "market" = désactivé) : plafond de volatilité, bougie de confirmation,
    // entrée sur repli ("limit_ma" ou "limit_atr", valable limit_bars bougies), stop au point d'entrée à +X R
    atr_max_ratio: 0, confirm_close_ratio: 0, entry_mode: "market", pullback_atr: 0.5, limit_bars: 4, breakeven_r: 0,
    // Filtre v5 (désactivé par défaut) : pas de signal si un pivot de la veille (PP, R1, S1,
    // plus haut, plus bas) est devant le prix d'entrée à moins de pivot_clearance_r R
    pivot_filter: false, pivot_clearance_r: 1,
  },
  divergence: {
    rsi_period: 14, pivot_left: 5, pivot_right: 3, min_bars_between: 5, max_bars_between: 60,
    sr_lookback: 200, sr_min_touches: 2, zone_atr_mult: 0.5, atr_period: 14,
    require_zone: true, include_hidden: false, sl_atr_mult: 1.0, tp_atr_mult: 2.5,
  },
  ipa: {
    // Setup : "sweep_fvg" (prise de liquidité → CHoCH → FVG), "bos_ob" (BOS → order block) ou "both"
    setup: "sweep_fvg", swing_bars: 3, liquidity_lookback: 300, sweep_valid_bars: 20,
    fvg_min_atr: 0.1, ob_lookback: 10, entry_level: "mid", limit_bars: 12, atr_period: 14,
    // Stop derrière la mèche (+ marge en ATR) ; objectif = liquidité opposée à ≥ min_rr R
    // (sinon fallback_rr R), plafonné à max_rr R (0 = sans plafond)
    stop_buffer_atr: 0.1, min_rr: 1.5, max_rr: 5, fallback_rr: 2, breakeven_r: 0,
    // Filtres (désactivés par défaut) : premium / discount, sessions UTC, structure de
    // l'unité supérieure, plus haut / plus bas de la veille comme liquidité
    premium_discount: false, session_filter: false, sessions: ["07:00-10:00", "12:00-15:00"],
    excluded_days: [], htf_filter: false, htf_timeframe: "4h", prev_day_liquidity: false,
  },
};
