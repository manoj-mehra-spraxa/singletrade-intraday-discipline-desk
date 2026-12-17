import { useState } from 'react';
import { Check, XCircle } from 'lucide-react';
import { computePositionSizing } from '../lib/tradingRules';
import type { InstrumentKind, TradeDirection } from '../lib/types';

interface CalculatorViewProps {
  defaultCapital: number | null;
}

export function CalculatorView({ defaultCapital }: CalculatorViewProps) {
  const [capital, setCapital] = useState<number>(defaultCapital ?? 100000);
  const [kind, setKind] = useState<InstrumentKind>('EQUITY');
  const [misLeverage, setMisLeverage] = useState<number>(5);
  const [lotSize, setLotSize] = useState<number>(1);
  const [direction, setDirection] = useState<TradeDirection>('BUY');
  const [entryPrice, setEntryPrice] = useState<number>(500);
  const [stopLossPrice, setStopLossPrice] = useState<number>(495);
  const [targetPrice, setTargetPrice] = useState<number>(530);

  const availableMargin = kind === 'EQUITY' ? capital * misLeverage : capital;

  const result = computePositionSizing({
    capital,
    availableMargin,
    entryPrice,
    stopLossPrice,
    targetPrice,
    lotSize,
    direction,
    kind,
  });

  const applyTestCase = (mode: 'valid' | 'wide_sl' | 'small_target') => {
    setCapital(100000);
    setKind('EQUITY');
    setMisLeverage(5);
    setLotSize(1);
    setDirection('BUY');
    if (mode === 'valid') {
      setEntryPrice(500);
      setStopLossPrice(495);
      setTargetPrice(530);
    } else if (mode === 'wide_sl') {
      setCapital(10000);
      setEntryPrice(500);
      setStopLossPrice(150);
      setTargetPrice(700);
    } else {
      setEntryPrice(500);
      setStopLossPrice(495);
      setTargetPrice(505);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            Position Sizing &amp; Risk Calculator
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Stateless sizing check for 3% max capital risk, ₹40 + 0.08% charges buffer, MIS margin cap, and 5%–10% targets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => applyTestCase('valid')}
            className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Valid 1% Stop
          </button>
          <button
            type="button"
            onClick={() => applyTestCase('wide_sl')}
            className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Wide Stop (Skip)
          </button>
          <button
            type="button"
            onClick={() => applyTestCase('small_target')}
            className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Target &lt; 5% (Reject)
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Inputs */}
        <section className="lg:col-span-5 border border-slate-200 bg-white rounded-lg p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
            Parameters {defaultCapital === null ? '(RMS Capital Not Synced)' : '(Synced RMS Baseline)'}
          </h2>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="calc-capital" className="block text-xs font-medium text-slate-600 mb-1">
                Account Capital (₹)
              </label>
              <input
                id="calc-capital"
                type="number"
                min={1000}
                step={5000}
                value={capital}
                onChange={(e) => setCapital(Number(e.target.value) || 0)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="calc-kind" className="block text-xs font-medium text-slate-600 mb-1">
                Instrument Type
              </label>
              <select
                id="calc-kind"
                value={kind}
                onChange={(e) => {
                  const next = e.target.value as InstrumentKind;
                  setKind(next);
                  setLotSize(next === 'INDEX_OPTION' ? 75 : 1);
                }}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 bg-white"
              >
                <option value="EQUITY">NIFTY 50 Equity (MIS)</option>
                <option value="INDEX_OPTION">Index Option (NFO)</option>
              </select>
            </div>

            <div>
              <label htmlFor="calc-lot" className="block text-xs font-medium text-slate-600 mb-1">
                Lot Size
              </label>
              <input
                id="calc-lot"
                type="number"
                min={1}
                value={lotSize}
                onChange={(e) => setLotSize(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="calc-dir" className="block text-xs font-medium text-slate-600 mb-1">
                Direction
              </label>
              <select
                id="calc-dir"
                value={direction}
                onChange={(e) => setDirection(e.target.value as TradeDirection)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 bg-white"
              >
                <option value="BUY">BUY (Long)</option>
                <option value="SELL">SELL (Short)</option>
              </select>
            </div>

            <div>
              <label htmlFor="calc-entry" className="block text-xs font-medium text-slate-600 mb-1">
                Entry Price (₹)
              </label>
              <input
                id="calc-entry"
                type="number"
                step="0.05"
                value={entryPrice}
                onChange={(e) => setEntryPrice(Number(e.target.value) || 0)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="calc-sl" className="block text-xs font-medium text-slate-600 mb-1">
                Stop-Loss Price (₹)
              </label>
              <input
                id="calc-sl"
                type="number"
                step="0.05"
                value={stopLossPrice}
                onChange={(e) => setStopLossPrice(Number(e.target.value) || 0)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums text-red-700"
              />
            </div>

            <div>
              <label htmlFor="calc-target" className="block text-xs font-medium text-slate-600 mb-1">
                Target Price (₹)
              </label>
              <input
                id="calc-target"
                type="number"
                step="0.05"
                value={targetPrice}
                onChange={(e) => setTargetPrice(Number(e.target.value) || 0)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums text-emerald-700"
              />
            </div>

            {kind === 'EQUITY' && (
              <div>
                <label htmlFor="calc-lev" className="block text-xs font-medium text-slate-600 mb-1">
                  MIS Margin Multiplier
                </label>
                <input
                  id="calc-lev"
                  type="number"
                  min={1}
                  max={5}
                  value={misLeverage}
                  onChange={(e) =>
                    setMisLeverage(Math.min(5, Math.max(1, Number(e.target.value) || 1)))
                  }
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums text-slate-900"
                />
              </div>
            )}
          </div>
        </section>

        {/* Computed Output */}
        <section
          aria-label="Computed position sizing output"
          className="lg:col-span-7 border border-slate-200 bg-white rounded-lg p-5 space-y-5"
          data-testid="calculator-result"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              {result.isValid ? (
                <Check className="w-5 h-5 text-emerald-700" />
              ) : (
                <XCircle className="w-5 h-5 text-red-700" />
              )}
              <h2 className="text-base font-semibold text-slate-900">
                {result.isValid ? 'Valid Trade Sizing' : 'Skip Trade — Criteria Failed'}
              </h2>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              Max Risk 3%: ₹{Math.round(result.maxRiskRupees).toLocaleString('en-IN')}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div className="border border-slate-200 rounded-md p-3">
              <div className="text-xs text-slate-500">Computed Quantity</div>
              <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-slate-900">
                {result.quantity}
              </div>
              <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                {lotSize > 1 ? `${result.quantity / lotSize} lots × ${lotSize}` : 'Equity shares'}
              </div>
            </div>

            <div className="border border-slate-200 rounded-md p-3">
              <div className="text-xs text-slate-500">Actual Risk + Charges</div>
              <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-slate-900">
                {result.actualRiskPct.toFixed(2)}%
              </div>
              <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                ₹{Math.round(result.actualRiskRupees).toLocaleString('en-IN')} (Est. ₹{result.chargesBuffer})
              </div>
            </div>

            <div className="border border-slate-200 rounded-md p-3">
              <div className="text-xs text-slate-500">Reward : Risk Ratio</div>
              <div
                className={`mt-1 text-2xl font-mono font-semibold tabular-nums ${
                  result.rewardRiskRatio >= 1.7 ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {result.rewardRiskRatio.toFixed(2)} : 1
              </div>
              <div className="text-xs text-slate-500 mt-0.5">Min required 1.70 : 1</div>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4 space-y-2 text-sm font-mono tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-600">Risk per Unit |Entry − SL|</span>
              <span className="text-slate-900">₹{result.riskPerUnit.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Margin Required (Qty × Entry)</span>
              <span className="text-slate-900">
                ₹{Math.round(result.marginRequired).toLocaleString('en-IN')} / ₹
                {Math.round(result.availableMargin).toLocaleString('en-IN')}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Target 1 (5% Capital · Book 50%)</span>
              <span className="text-emerald-700 font-medium">
                ₹{result.target5Price.toFixed(2)} (+₹{Math.round(result.target5ProfitRupees).toLocaleString('en-IN')})
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Target 2 (10% Capital · Full Exit)</span>
              <span className="text-emerald-800 font-semibold">
                ₹{result.target10Price.toFixed(2)} (+₹{Math.round(result.target10ProfitRupees).toLocaleString('en-IN')})
              </span>
            </div>
          </div>

          {result.rejectionReasons.length > 0 && (
            <div className="rounded-md border border-red-200 bg-red-50 p-3 space-y-1">
              <div className="text-xs font-semibold text-red-900">Rejection Reasons</div>
              <ul className="list-disc pl-4 text-xs text-red-800 space-y-0.5">
                {result.rejectionReasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
