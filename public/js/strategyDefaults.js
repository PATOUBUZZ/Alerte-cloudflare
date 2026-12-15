/* =====================================================================
   strategyDefaults.js — Paramètres par défaut des stratégies.
   Identiques à engine/strategies/confluence.py et divergence.py.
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
  },
  divergence: {
    rsi_period: 14, pivot_left: 5, pivot_right: 3, min_bars_between: 5, max_bars_between: 60,
    sr_lookback: 200, sr_min_touches: 2, zone_atr_mult: 0.5, atr_period: 14,
    require_zone: true, include_hidden: false, sl_atr_mult: 1.0, tp_atr_mult: 2.5,
  },
};
