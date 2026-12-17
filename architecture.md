# Architecture — SingleTrade Intraday Discipline Desk

SingleTrade is a single-process, full-stack TypeScript application for disciplined intraday trading on NSE equities via **Angel One SmartAPI**. It enforces a strict one-trade-per-day rule, 3% max capital risk per trade, exchange-backed stop-losses, staged profit taking (+5% / +10%), 15:10 IST square-off, and automated weekly/monthly loss circuit breakers.

---

## 1. Tech Stack

| Layer | Technology | Notes |
|---|---|---|
| **Runtime** | Node.js 22+ (`tsx` runner) | Runs `server.ts` directly with TypeScript; unit tests use `node --experimental-strip-types --test`. |
| **Backend** | Express 4 (`express`) | Serves `/api/*` JSON/CSV endpoints, runs the 5s background bot loop, and serves Vite (dev) or `dist/` (prod). |
| **Frontend** | React 19 + TypeScript + Tailwind CSS v4 | Built with Vite 8 (`@vitejs/plugin-react`, `@tailwindcss/vite`). Icons via `lucide-react`. |
| **Broker API** | Angel One SmartAPI (`https://apiconnect.angelone.in`) | Native `fetch` with RFC-6238 TOTP generation via Node `node:crypto` (no external SDK). |
| **Persistence** | Local filesystem (`data/`) | `agent_state.json` (atomic temp+rename) and `trade_journal.csv`, plus daily `scripmaster.json`. |
| **Deployment** | `systemd` on Linux VM (Oracle Cloud Always Free) | Required for 24x7 background loop, persistent `data/`, and static IPv4 for SmartAPI orders. |

---

## 2. Repository Layout

```text
.
├── server.ts                      # Express server, HTTP API, global mutex, background bot loop, SmartAPI orchestration
├── index.html                     # Vite SPA entry HTML
├── package.json                   # Scripts: dev, start, build, lint, test
├── tsconfig.json                  # TypeScript config (ES2022, bundler resolution, noEmit)
├── vite.config.ts                 # Vite + React + Tailwind v4 config (with DISABLE_HMR support)
├── deploy/
│   └── singletrade.service        # systemd unit file for 24x7 VM execution
├── data/                          # Runtime state (gitignored in production)
│   ├── agent_state.json           # Persisted DeskSessionState + WatchlistCandidate[]
│   ├── trade_journal.csv          # Closed trade ledger (source of truth for circuit breakers)
│   └── scripmaster.json           # Cached Angel One OpenAPIScripMaster.json (refreshed daily)
└── src/
    ├── main.tsx                   # React root mount
    ├── index.css                  # Tailwind CSS entry
    ├── App.tsx                    # Top-level shell, 4-tab navigation, 5s state polling, API handlers
    ├── components/
    │   ├── DeskView.tsx           # Live bot controls, watchlist scanner table, active position panel, chart
    │   ├── IntradayChart.tsx      # 5-min candlestick + ORH/ORL + VWAP + EMA9/EMA21 visualization
    │   ├── CalculatorView.tsx     # Standalone 3% risk & position sizing calculator
    │   ├── JournalView.tsx        # Closed trade history, P&L stats, CSV export
    │   └── RulesSafetyView.tsx    # Paper/Live mode gate (20 paper trades + "GO LIVE"), circuit breakers, SmartAPI status
    └── lib/
        ├── types.ts               # Shared TypeScript interfaces & union types
        ├── botEngine.ts           # Pure strategy math: ORB signal, VWAP, EMA9/21, sizing, charges, tick rounding
        ├── tradingRules.ts        # Pure risk & lifecycle rules: sizing validation, circuit breakers, position step machine, CSV I/O
        ├── tradingRules.test.ts   # Node built-in test suite for sizing, signals, circuit breakers, CSV escaping
        ├── smartApiClient.ts      # Angel One SmartAPI HTTP client, TOTP login, auto JWT refresh on 401/AG8001-3
        └── scripMaster.ts         # Downloads & caches OpenAPIScripMaster.json, resolves NSE -EQ symbol tokens
```

---

## 3. System Components & Boundaries

### 3.1 Backend (`server.ts`)
- **Single-process architecture**: Express serves both the REST API and the frontend (Vite middleware in development, static `dist/` in production) on port `3000`.
- **Concurrency control (`withLock`)**: A promise-chain mutex serializes every state-mutating HTTP route (`locked(...)`) and the background loop (`runAutoBackgroundCycle`). This prevents race conditions between manual user actions (e.g., `/api/trade/exit`, `/api/bot/stop`) and background scanning/order polling.
- **Atomic file persistence**: `saveStore` and `saveJournal` write to `*.tmp` and `fs.renameSync` to prevent half-written files. If `data/agent_state.json` is unreadable/corrupt on load, `loadStore` throws and refuses to reset state so an open live position is never silently orphaned.
- **Day rollover**: When `session.date !== todayIst` and `activePosition === null`, `loadStore` resets `botStatus` to `IDLE`, clears `autoRunning` and `lastClosedTradeId`, and resets watchlist candle snapshots while preserving resolved symbol tokens.
- **Network security**: Defaults to `HOST=127.0.0.1`. Binding to a non-loopback address (e.g., `0.0.0.0`) without `DESK_PASSWORD` throws at startup. When `DESK_PASSWORD` is set, `requireDeskPassword` enforces HTTP Basic auth using constant-time SHA-256 comparison (`crypto.timingSafeEqual`).

### 3.2 Domain Logic (`src/lib/`)
The domain layer is pure and deterministic, decoupled from Express and `fs` (except `scripMaster.ts`):
- **`botEngine.ts`**:
  - `BUILTIN_WATCHLIST`: 15 liquid NSE large-cap equities (normalized to `*-EQ`).
  - `detectBotSignal`: Evaluates closed 5-minute candles from `09:15 IST` (minimum 5 candles; first 3 form the 15-min Opening Range `ORH`/`ORL`). Requires fresh ORB cross + volume > prior average volume + price & EMA(9/21) alignment with VWAP.
  - `botSize`: Iterative quantity sizing ensuring `qty * |entry - sl| + charges <= 3% * capital`, capped by `5x` MIS leverage.
  - `botCharges`: `₹40 + 0.08% * turnover`.
- **`tradingRules.ts`**:
  - `computePositionSizing`: Full validation (SL side, R:R >= 1.7:1 when target provided, 3% risk cap, margin cap).
  - `evaluateCircuitBreakers`: Computes `tradedToday`, `paperTradeCount` (>= 20 required for LIVE), `consecutiveLiveLosingDays` (>= 2 forces `paperOnlyNextDay`), `weeklyLivePnlPct` (<= -6% halts), and `monthlyLivePnlPct` (<= -10% halts) from `trade_journal.csv`.
  - `manageActivePositionStep`: Pure state-transition evaluator for an open position (time exit at `15:10 IST`, SL hit, T1 `+5%` half-book + SL move, optional swing trail, T2 `+10%` full exit).
  - `parseJournalCsv` / `serializeJournalCsv`: CSV persistence with newline stripping and formula-injection neutralization (`'`).

### 3.3 Broker Integration (`src/lib/smartApiClient.ts` & `src/lib/scripMaster.ts`)
- **Authentication**: Generates 6-digit TOTP from `ANGEL_TOTP_SECRET` and logs in via `/rest/auth/angelbroking/user/v1/loginByPassword`. Cached for up to 4 hours.
- **Transparent JWT refresh**: `setJwtRefresher` registers a callback so any `401` or SmartAPI auth error (`AG8001`, `AG8002`, `AG8003`) triggers a single re-login and retries the failed request once.
- **Market data & orders**: Fetches RMS net capital, 5-minute historical candles, LTP quotes, order book status/average fill price, and places/cancels `LIMIT` (marketable), `MARKET`, and `STOPLOSS_MARKET` (`INTRADAY`) orders.
- **Scrip Master**: Downloads `OpenAPIScripMaster.json` once per IST day to `data/scripmaster.json` and maps `NSE` `*-EQ` symbols to numeric tokens.

### 3.4 Frontend (`src/App.tsx` & `src/components/`)
- **Stateless client**: All trading state lives on the server. `App.tsx` fetches `/api/state` on mount and polls every `5s` whenever `session.autoRunning` is `true` or `session.activePosition` is non-null.
- **4-tab layout**:
  1. **Desk** (`DeskView.tsx` + `IntradayChart.tsx`): Bot arm/stop, one-shot live scan, watchlist table with ORB/VWAP/EMA/signal status, and active position monitor with manual exit.
  2. **Calculator** (`CalculatorView.tsx`): Interactive 3% risk & position sizing tool.
  3. **Journal** (`JournalView.tsx`): Historical trade table, win/loss/P&L metrics, and `/api/journal/export` download.
  4. **Rules & Safety** (`RulesSafetyView.tsx`): Paper/Live mode switcher (requires 20 paper trades + typing `GO LIVE`), circuit breaker status, runner SL policy (`BREAKEVEN_ONLY` vs `SWING_TRAIL`), and SmartAPI credential status.

---

## 4. HTTP API Surface

| Method & Path | Lock | Purpose |
|---|---|---|
| `GET /api/state` | No | Returns `session`, `watchlist`, `journal`, `circuitBreakers`, `smartApiStatus`. |
| `POST /api/session` | Yes | Updates `misLeverageEquity` (1–5), `runnerSlPolicy`, `watchlistSymbols`, or `selectedSymbol`. |
| `POST /api/tokens/resolve` | Yes | Resolves watchlist NSE tokens from `scripmaster.json` (`force` optional). |
| `POST /api/mode` | Yes | Switches between `PAPER` and `LIVE` (validates `GO LIVE`, RMS capital, and >= 20 paper trades). |
| `POST /api/bot/start` | Yes | Runs `armBot`: logs in, fetches RMS capital, checks circuit breakers, arms `autoRunning`. |
| `POST /api/bot/stop` | Yes | Pauses `autoRunning` (keeps any `activePosition` open). |
| `POST /api/bot/scan-once` | Yes | Runs `scanWatchlistLive` with `allowAutoEntry: false` for manual inspection. |
| `POST /api/trade/exit` | Yes | Cancels live SL (or journals if already filled), places `MARKET` exit, logs to journal. |
| `GET /api/journal/export` | No | Streams `data/trade_journal.csv` as a downloadable attachment. |
