import type { ActivePosition, WatchlistCandidate } from '../lib/types';

interface IntradayChartProps {
  candidate: WatchlistCandidate | undefined;
  activePosition: ActivePosition | null;
}

export function IntradayChart({
  candidate,
  activePosition,
}: IntradayChartProps) {
  if (!candidate) {
    return null;
  }

  const bars = candidate.candles;
  const isPositionForSymbol = activePosition?.symbol === candidate.symbol;

  if (bars.length === 0) {
    return (
      <div className="border border-slate-200 bg-white rounded-lg p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-4 pb-3 border-b border-slate-100">
          <div className="flex flex-wrap items-baseline gap-3">
            <h3 className="text-base font-semibold text-slate-900">{candidate.symbol}</h3>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              NSE · Token {candidate.token ?? 'Pending'}
            </span>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            LTP {candidate.ltp !== null ? `₹${candidate.ltp.toFixed(2)}` : '—'}
          </span>
        </div>

        <div
          className="h-64 flex flex-col items-center justify-center text-center px-6"
          data-testid="intraday-chart-empty"
        >
          <p className="text-sm font-medium text-slate-800">
            No live 5-minute candles loaded for {candidate.symbol} yet.
          </p>
          <p className="text-xs text-slate-500 mt-1 max-w-md leading-relaxed">
            Charts plot closed 5-minute candles directly from Angel One SmartAPI{' '}
            <span className="font-mono">getCandleData()</span> starting at 09:15 IST. No synthetic or fallback candles are generated.
          </p>
        </div>
      </div>
    );
  }

  const width = 760;
  const height = 310;
  const padLeft = 18;
  const padRight = 68;
  const padTop = 20;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const entryLine = isPositionForSymbol ? activePosition.entryPrice : undefined;
  const slLine = isPositionForSymbol
    ? activePosition.currentSl
    : candidate.signal?.suggestedSl ?? undefined;
  const t5Line = isPositionForSymbol ? activePosition.target5Price : undefined;
  const t10Line = isPositionForSymbol ? activePosition.target10Price : undefined;

  const allValues = [
    ...bars.flatMap((b) => [b.high, b.low, b.vwap, b.ema9, b.ema21]),
    ...(candidate.openingRangeHigh !== null ? [candidate.openingRangeHigh] : []),
    ...(candidate.openingRangeLow !== null ? [candidate.openingRangeLow] : []),
    ...(candidate.ltp !== null ? [candidate.ltp] : []),
    ...(entryLine ? [entryLine] : []),
    ...(slLine ? [slLine] : []),
    ...(t5Line ? [t5Line] : []),
    ...(t10Line ? [t10Line] : []),
  ];

  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const span = Math.max(2, rawMax - rawMin);
  const minPrice = rawMin - span * 0.12;
  const maxPrice = rawMax + span * 0.12;

  const yForPrice = (price: number) => {
    const ratio = (price - minPrice) / (maxPrice - minPrice);
    return padTop + plotH - ratio * plotH;
  };

  const xStep = bars.length > 1 ? plotW / Math.max(bars.length, 10) : plotW / 10;
  const xForIndex = (idx: number) => padLeft + idx * xStep + xStep * 0.5;
  const candleWidth = Math.max(6, Math.min(18, xStep * 0.52));

  const buildPath = (accessor: (b: (typeof bars)[number]) => number) =>
    bars
      .map((b, i) => `${i === 0 ? 'M' : 'L'} ${xForIndex(i).toFixed(1)} ${yForPrice(accessor(b)).toFixed(1)}`)
      .join(' ');

  const orh = candidate.openingRangeHigh;
  const orl = candidate.openingRangeLow;
  const orbTopY = orh !== null ? yForPrice(orh) : null;
  const orbBottomY = orl !== null ? yForPrice(orl) : null;
  const orbHeight =
    orbTopY !== null && orbBottomY !== null ? Math.max(2, orbBottomY - orbTopY) : null;

  const gridTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const p = minPrice + (maxPrice - minPrice) * t;
    return { price: p, y: yForPrice(p) };
  });

  const displayLtp = candidate.ltp ?? bars[bars.length - 1].close;

  return (
    <div className="border border-slate-200 bg-white rounded-lg p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-4 pb-3 border-b border-slate-100">
        <div className="flex flex-wrap items-baseline gap-3">
          <h3 className="text-base font-semibold text-slate-900">{candidate.symbol}</h3>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            5-min Closed Candles · NSE · Token {candidate.token ?? '—'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
          <span className="text-slate-900 font-semibold">
            LTP ₹{displayLtp.toFixed(2)}
          </span>
          {candidate.vwap !== null && (
            <span className="text-amber-700">VWAP ₹{candidate.vwap.toFixed(2)}</span>
          )}
          {candidate.ema9 !== null && (
            <span className="text-teal-700">9 EMA ₹{candidate.ema9.toFixed(2)}</span>
          )}
          {candidate.ema21 !== null && (
            <span className="text-slate-600">21 EMA ₹{candidate.ema21.toFixed(2)}</span>
          )}
        </div>
      </div>

      <div className="mt-3 w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto block"
          role="img"
          aria-label={`5-minute intraday candlestick chart for ${candidate.symbol}`}
          data-testid="intraday-chart"
        >
          {/* Price gridlines */}
          {gridTicks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={tick.y}
                x2={width - padRight}
                y2={tick.y}
                stroke="#F1F5F9"
                strokeWidth="1"
              />
              <text
                x={width - padRight + 6}
                y={tick.y + 3.5}
                fill="#64748B"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
              >
                {tick.price.toFixed(1)}
              </text>
            </g>
          ))}

          {/* Opening Range 15m band */}
          {orbTopY !== null && orbBottomY !== null && orbHeight !== null && (
            <>
              <rect
                x={padLeft}
                y={orbTopY}
                width={plotW}
                height={orbHeight}
                fill="#F8FAFC"
                opacity="0.85"
              />
              <line
                x1={padLeft}
                y1={orbTopY}
                x2={width - padRight}
                y2={orbTopY}
                stroke="#94A3B8"
                strokeWidth="1"
                strokeDasharray="4 4"
              />
              <line
                x1={padLeft}
                y1={orbBottomY}
                x2={width - padRight}
                y2={orbBottomY}
                stroke="#CBD5E1"
                strokeWidth="1"
                strokeDasharray="4 4"
              />
            </>
          )}

          {/* Active Position Lines */}
          {entryLine && entryLine >= minPrice && entryLine <= maxPrice && (
            <g>
              <line
                x1={padLeft}
                y1={yForPrice(entryLine)}
                x2={width - padRight}
                y2={yForPrice(entryLine)}
                stroke="#0F172A"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              <text
                x={padLeft + 4}
                y={yForPrice(entryLine) - 4}
                fill="#0F172A"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
              >
                Entry {entryLine.toFixed(1)}
              </text>
            </g>
          )}

          {slLine && slLine >= minPrice && slLine <= maxPrice && (
            <g>
              <line
                x1={padLeft}
                y1={yForPrice(slLine)}
                x2={width - padRight}
                y2={yForPrice(slLine)}
                stroke="#DC2626"
                strokeWidth="1.25"
                strokeDasharray="5 3"
              />
              <text
                x={padLeft + 4}
                y={yForPrice(slLine) - 4}
                fill="#DC2626"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
              >
                SL {slLine.toFixed(1)}
              </text>
            </g>
          )}

          {t5Line && t5Line >= minPrice && t5Line <= maxPrice && (
            <g>
              <line
                x1={padLeft}
                y1={yForPrice(t5Line)}
                x2={width - padRight}
                y2={yForPrice(t5Line)}
                stroke="#16A34A"
                strokeWidth="1.25"
                strokeDasharray="5 3"
              />
              <text
                x={padLeft + 4}
                y={yForPrice(t5Line) - 4}
                fill="#15803D"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
              >
                T1 (+5%) {t5Line.toFixed(1)}
              </text>
            </g>
          )}

          {t10Line && t10Line >= minPrice && t10Line <= maxPrice && (
            <g>
              <line
                x1={padLeft}
                y1={yForPrice(t10Line)}
                x2={width - padRight}
                y2={yForPrice(t10Line)}
                stroke="#0F766E"
                strokeWidth="1.25"
              />
              <text
                x={padLeft + 4}
                y={yForPrice(t10Line) - 4}
                fill="#0F766E"
                fontSize="10"
                fontFamily="IBM Plex Mono, monospace"
              >
                T2 (+10%) {t10Line.toFixed(1)}
              </text>
            </g>
          )}

          {/* Moving averages & VWAP */}
          {bars.length > 1 && (
            <>
              <path d={buildPath((b) => b.vwap)} fill="none" stroke="#D97706" strokeWidth="1.5" />
              <path d={buildPath((b) => b.ema21)} fill="none" stroke="#64748B" strokeWidth="1.25" />
              <path d={buildPath((b) => b.ema9)} fill="none" stroke="#0D9488" strokeWidth="1.5" />
            </>
          )}

          {/* Candlesticks */}
          {bars.map((bar, idx) => {
            const x = xForIndex(idx);
            const yHigh = yForPrice(bar.high);
            const yLow = yForPrice(bar.low);
            const yOpen = yForPrice(bar.open);
            const yClose = yForPrice(bar.close);
            const isUp = bar.close >= bar.open;
            const color = isUp ? '#16A34A' : '#DC2626';
            const bodyY = Math.min(yOpen, yClose);
            const bodyH = Math.max(2, Math.abs(yClose - yOpen));

            return (
              <g key={`${bar.time}-${idx}`}>
                <line x1={x} y1={yHigh} x2={x} y2={yLow} stroke={color} strokeWidth="1.25" />
                <rect
                  x={x - candleWidth / 2}
                  y={bodyY}
                  width={candleWidth}
                  height={bodyH}
                  fill={color}
                  rx="1"
                />
                {(idx % 3 === 0 || idx === bars.length - 1) && (
                  <text
                    x={x}
                    y={height - 8}
                    textAnchor="middle"
                    fill="#64748B"
                    fontSize="10"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {bar.time}
                  </text>
                )}
              </g>
            );
          })}

          {/* Current LTP marker */}
          <g>
            <rect
              x={width - padRight + 2}
              y={yForPrice(displayLtp) - 9}
              width={62}
              height={18}
              fill="#0F172A"
              rx="3"
            />
            <text
              x={width - padRight + 8}
              y={yForPrice(displayLtp) + 3.5}
              fill="#FFFFFF"
              fontSize="10"
              fontWeight="600"
              fontFamily="IBM Plex Mono, monospace"
            >
              {displayLtp.toFixed(1)}
            </text>
          </g>
        </svg>
      </div>

      <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 font-mono tabular-nums">
        <span>
          ORB 15m:{' '}
          {orh !== null && orl !== null
            ? `₹${orl.toFixed(2)} – ₹${orh.toFixed(2)}`
            : 'Needs 3 closed candles (09:15–09:30)'}
        </span>
        <span>
          {bars.length} closed bars · Last scan {candidate.lastScannedIst ?? '—'}
        </span>
      </div>
    </div>
  );
}
