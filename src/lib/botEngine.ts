import type {
  BotSignalSnapshot,
  CandleBar,
  TradeDirection,
} from './types.ts';

export const BOT_TICK = 0.05;
export const BOT_MAX_RISK = 0.03;
export const BOT_T1_PCT = 0.05;
export const BOT_T2_PCT = 0.10;
export const BOT_DEFAULT_EQUITY_LEVERAGE = 5;

export const BUILTIN_WATCHLIST: string[] = [
  'RELIANCE',
  'HDFCBANK',
  'ICICIBANK',
  'INFY',
  'TCS',
  'SBIN',
  'AXISBANK',
  'KOTAKBANK',
  'LT',
  'ITC',
  'BHARTIARTL',
  'BAJFINANCE',
  'MARUTI',
  'HINDUNILVR',
  'SUNPHARMA',
];

export function normalizeEquitySymbol(symbol: string): string {
  const clean = symbol.trim().toUpperCase();
  if (!clean) return '';
  return clean.endsWith('-EQ') ? clean : `${clean}-EQ`;
}

export function botTick(price: number): number {
  return Number((Math.round(price / BOT_TICK) * BOT_TICK).toFixed(2));
}

/**
 * Round-trip charges estimate from bot.py:
 * ₹40 + 0.08% of turnover (brokerage + STT + exchange + GST).
 * Tune here to match your Angel One contract notes.
 */
export function botCharges(turnover: number): number {
  return 40 + 0.0008 * turnover;
}

/**
 * Actual statutory Angel One NSE Equity MIS intraday round-trip costs:
 * ₹40 flat brokerage + 0.025% sell STT + NSE txn + SEBI + stamp + 18% GST (~0.02% turnover).
 */
export function estimateNseMisCharges(turnover: number): number {
  return 40 + 0.0002 * turnover;
}

/**
 * Exact iterative sizing algorithm from bot.py:
 * Qty so that loss at SL + charges <= 3% of capital, capped by 5x MIS margin. 0 = skip.
 */
export function botSize(params: {
  capital: number;
  entry: number;
  sl: number;
  leverage?: number;
  lotSize?: number;
  riskPct?: number;
  chargesFn?: (turnover: number) => number;
}): number {
  const {
    capital,
    entry,
    sl,
    leverage = BOT_DEFAULT_EQUITY_LEVERAGE,
    lotSize = 1,
    riskPct = BOT_MAX_RISK,
    chargesFn = botCharges,
  } = params;

  const riskUnit = Math.abs(entry - sl);
  if (riskUnit <= 0 || capital <= 0 || entry <= 0) {
    return 0;
  }

  // Hard invariant: never exceed BOT_MAX_RISK (3% of capital)
  const effectiveRiskPct = Math.max(0, Math.min(BOT_MAX_RISK, riskPct));
  const budget = effectiveRiskPct * capital;
  const step = Math.max(1, Math.floor(lotSize));

  const maxRiskQty = Math.floor(budget / riskUnit / step) * step;
  const maxMarginQty = Math.floor((capital * leverage) / entry / step) * step;
  let qty = Math.min(maxRiskQty, maxMarginQty);

  while (qty > 0 && qty * riskUnit + chargesFn(2 * qty * entry) > budget) {
    qty -= step;
  }

  return Math.max(0, qty);
}

/**
 * Exact EMA from bot.py: seeded with vals[0], k = 2 / (n + 1).
 */
export function botEma(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const k = 2 / (period + 1);
  let e = values[0];
  for (let i = 1; i < values.length; i++) {
    e = values[i] * k + e * (1 - k);
  }
  return e;
}

/**
 * Exact VWAP across today's closed 5-min candles:
 * sum(((high + low + close) / 3) * volume) / sum(volume)
 */
export function botVwap(candles: Pick<CandleBar, 'high' | 'low' | 'close' | 'volume'>[]): number {
  const totalVol = candles.reduce((acc, c) => acc + c.volume, 0);
  if (totalVol <= 0) return 0;
  const weightedSum = candles.reduce(
    (acc, c) => acc + ((c.high + c.low + c.close) / 3) * c.volume,
    0
  );
  return weightedSum / totalVol;
}

/**
 * Exact signal(c) logic from bot.py on today's closed 5-min candles from 9:15 AM IST.
 * Requires >= 5 closed candles (first 3 form the 15-min Opening Range 9:15-9:30).
 */
export function detectBotSignal(
  candles: Pick<CandleBar, 'open' | 'high' | 'low' | 'close' | 'volume'>[]
): BotSignalSnapshot {
  if (candles.length < 5) {
    const orh = candles.length > 0 ? Math.max(...candles.slice(0, 3).map((x) => x.high)) : 0;
    const orl = candles.length > 0 ? Math.min(...candles.slice(0, 3).map((x) => x.low)) : 0;
    return {
      hasSignal: false,
      direction: null,
      suggestedSl: null,
      orh: botTick(orh),
      orl: botTick(orl),
      vwap: botTick(botVwap(candles)),
      ema9: botTick(botEma(candles.map((c) => c.close), 9)),
      ema21: botTick(botEma(candles.map((c) => c.close), 21)),
      lastVolume: candles[candles.length - 1]?.volume ?? 0,
      avgPriorVolume: 0,
      volumeConfirmed: false,
      orbBreakoutConfirmed: false,
      vwapAligned: false,
      emaAligned: false,
      reason: 'Waiting for at least 5 closed 5-min candles from 09:15 IST.',
    };
  }

  const orh = Math.max(...candles.slice(0, 3).map((x) => x.high));
  const orl = Math.min(...candles.slice(0, 3).map((x) => x.low));
  const vwap = botVwap(candles);
  const closes = candles.map((x) => x.close);
  const ema9 = botEma(closes, 9);
  const ema21 = botEma(closes, 21);

  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const priorAvgVol =
    candles.slice(0, -1).reduce((acc, x) => acc + x.volume, 0) / (candles.length - 1);

  const volumeConfirmed = last.volume > priorAvgVol;
  const buyBreakout = last.close > orh && prev.close <= orh;
  const sellBreakdown = last.close < orl && prev.close >= orl;

  const buyValid = volumeConfirmed && buyBreakout && last.close > vwap && ema9 > ema21;
  const sellValid = volumeConfirmed && sellBreakdown && last.close < vwap && ema9 < ema21;

  if (buyValid) {
    return {
      hasSignal: true,
      direction: 'BUY',
      suggestedSl: botTick(last.low),
      orh: botTick(orh),
      orl: botTick(orl),
      vwap: botTick(vwap),
      ema9: botTick(ema9),
      ema21: botTick(ema21),
      lastVolume: last.volume,
      avgPriorVolume: Math.round(priorAvgVol),
      volumeConfirmed: true,
      orbBreakoutConfirmed: true,
      vwapAligned: true,
      emaAligned: true,
      reason: `BUY ORB breakout above ₹${botTick(orh).toFixed(2)} with ${(last.volume / priorAvgVol).toFixed(2)}x avg vol, close > VWAP, EMA9 > EMA21.`,
    };
  }

  if (sellValid) {
    return {
      hasSignal: true,
      direction: 'SELL',
      suggestedSl: botTick(last.high),
      orh: botTick(orh),
      orl: botTick(orl),
      vwap: botTick(vwap),
      ema9: botTick(ema9),
      ema21: botTick(ema21),
      lastVolume: last.volume,
      avgPriorVolume: Math.round(priorAvgVol),
      volumeConfirmed: true,
      orbBreakoutConfirmed: true,
      vwapAligned: true,
      emaAligned: true,
      reason: `SELL ORB breakdown below ₹${botTick(orl).toFixed(2)} with ${(last.volume / priorAvgVol).toFixed(2)}x avg vol, close < VWAP, EMA9 < EMA21.`,
    };
  }

  const bullishBias = last.close >= vwap || ema9 >= ema21;
  return {
    hasSignal: false,
    direction: null,
    suggestedSl: null,
    orh: botTick(orh),
    orl: botTick(orl),
    vwap: botTick(vwap),
    ema9: botTick(ema9),
    ema21: botTick(ema21),
    lastVolume: last.volume,
    avgPriorVolume: Math.round(priorAvgVol),
    volumeConfirmed,
    orbBreakoutConfirmed: last.close > orh || last.close < orl,
    vwapAligned: bullishBias ? last.close > vwap : last.close < vwap,
    emaAligned: bullishBias ? ema9 > ema21 : ema9 < ema21,
    reason: !volumeConfirmed
      ? `Volume ${Math.round(last.volume).toLocaleString('en-IN')} ≤ avg ${Math.round(priorAvgVol).toLocaleString('en-IN')}.`
      : 'No fresh ORB cross with VWAP + EMA 9/21 alignment.',
  };
}

/**
 * Marketable limit price from bot.py: tick(px * (1 + d * 0.002))
 */
export function computeMarketableLimitPrice(
  ltp: number,
  direction: TradeDirection
): number {
  const d = direction === 'BUY' ? 1 : -1;
  return botTick(ltp * (1 + d * 0.002));
}

export function enrichCandlesWithIndicators(
  rawBars: Array<{
    time: string;
    minutes: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>
): CandleBar[] {
  const result: CandleBar[] = [];
  for (let i = 0; i < rawBars.length; i++) {
    const slice = rawBars.slice(0, i + 1);
    const closes = slice.map((b) => b.close);
    result.push({
      ...rawBars[i],
      vwap: botTick(botVwap(slice)),
      ema9: botTick(botEma(closes, 9)),
      ema21: botTick(botEma(closes, 21)),
    });
  }
  return result;
}
