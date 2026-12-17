# Execution & Data Flows — SingleTrade

This document describes the runtime lifecycle, trading decision pipeline, order execution safety, and circuit-breaker feedback loop.

---

## 1. High-Level Daily Lifecycle

```mermaid
flowchart TD
    A[Server Start / 5s Tick] --> B{AUTO_START=true & Weekday 09:15-13:30 IST?}
    B -- Yes, not armed today --> C[armBot under withLock]
    B -- No --> D{autoRunning or activePosition?}
    C --> D

    D -- Neither --> E[Idle]
    D -- activePosition != null --> F[Poll Position every 15s]
    D -- autoRunning & no position --> G{IST Time}

    G -- "< 09:30" --> H[WAITING_930]
    G -- ">= 13:30" --> I[DONE_TODAY: No setup]
    G -- "09:30 - 13:30" --> J[Scan Watchlist every 60s]

    J --> K{Signal + Valid Size?}
    K -- No --> J
    K -- Yes --> L[executePickedTrade]
    L --> M{Filled?}
    M -- No --> N[DONE_TODAY / tradeAttemptedDate set]
    M -- Yes --> F
    F --> O{Exit Triggered?}
    O -- Yes --> P[closePositionToJournal -> trade_journal.csv]
```

---

## 2. Startup, Auto-Arming & Mutex

1. **Server boot (`startServer`)**:
   - Validates `HOST` / `DESK_PASSWORD` (refuses non-loopback binding without `DESK_PASSWORD`).
   - Starts Express and a `5000ms` `setInterval` calling `autoArmIfDue()` and `runAutoBackgroundCycle()`.
2. **Auto-arming (`autoArmIfDue`)**:
   - Active only when `AUTO_START=true`, Monday–Friday, between `09:15` and `13:30 IST`, throttled to once per `60s`.
   - Acquires `withLock`, checks `session.autoArmedDate !== session.date`, and calls `armBot()`.
   - If SmartAPI login fails (`502`), `autoArmedDate` is **not** set so it retries next minute; if blocked by rules (`400`/`403`), `autoArmedDate` is set so it stands down for the day.
3. **Arming (`armBot`)**:
   - Forces fresh SmartAPI login (`ensureSmartApiSession(true)`) and fetches live RMS net capital (`fetchSmartApiRmsNet`).
   - Evaluates `evaluateCircuitBreakers(journal, capital, date)`:
     - Blocks (`403`) if `tradedToday || tradeAttemptedDate === date`.
     - Blocks (`403`) if `weeklyHalt` (-6%) or `monthlyHalt` (-10%).
     - Blocks (`403`) if `mode === 'LIVE'` and `paperTradeCount < 20`.
     - Auto-downgrades `LIVE` -> `PAPER` if `paperOnlyNextDay` (2+ consecutive live losing days).
   - Resolves any missing Scrip Master tokens, sets `autoRunning = true`, and triggers an immediate background cycle.

---

## 3. Watchlist Scan & Signal Pipeline (`scanWatchlistLive`)

Runs every `60s` between `09:30` and `13:30 IST` (or on demand via `POST /api/bot/scan-once` with `allowAutoEntry: false`):

1. Iterates through each symbol in `store.watchlist` that has a resolved NSE token (with a `400ms` delay between symbols to respect SmartAPI rate limits; per-symbol errors are recorded in `scanNote` without aborting the loop).
2. Fetches today's 5-minute candles (`09:15 IST` to current IST) and filters to **closed** candles only (`startMs + 5m <= nowMs`).
3. Enriches candles with cumulative **VWAP**, **EMA(9)**, and **EMA(21)** (`enrichCandlesWithIndicators`).
4. Runs `detectBotSignal(bars)` (requires `>= 5` closed candles):
   - **Opening Range**: `ORH = max(high)` and `ORL = min(low)` of the first 3 candles (`09:15–09:30 IST`).
   - **Volume confirmation**: `last.volume > avg(prior candles volume)`.
   - **BUY signal**: `last.close > ORH && prev.close <= ORH`, `last.close > VWAP`, `EMA9 > EMA21`, `volumeConfirmed`. Suggested SL = `botTick(last.low)`.
   - **SELL signal**: `last.close < ORL && prev.close >= ORL`, `last.close < VWAP`, `EMA9 < EMA21`, `volumeConfirmed`. Suggested SL = `botTick(last.high)`.
5. If a signal fires:
   - Fetches live LTP (`fetchSmartApiLtp`).
   - Rejects if LTP has already crossed back through `suggestedSl` (`(liveLtp - sl) * d <= 0`).
   - Computes quantity via `botSize` (`loss at SL + round-trip charges <= 3% of capital`, capped by `misLeverageEquity` margin).
   - If `qty >= 1` and `allowAutoEntry` is `true`, calls `executePickedTrade` and stops scanning further symbols for the cycle.

---

## 4. Trade Entry & Exchange SL Protection (`executePickedTrade`)

```mermaid
sequenceDiagram
    participant Bot as server.ts (withLock)
    participant Broker as Angel One SmartAPI
    participant Disk as data/agent_state.json

    Bot->>Disk: Set tradeAttemptedDate = today
    alt LIVE Mode
        Bot->>Broker: Place LIMIT order (LTP ± 0.2% marketable limit)
        loop Up to 12x every 5s (60s)
            Bot->>Broker: Poll order status
        end
        alt Not Complete after 60s
            Bot->>Broker: Cancel order & re-check filledshares
            alt 0 shares filled
                Bot->>Disk: botStatus = DONE_TODAY (stop)
            end
        end
        Bot->>Broker: Place STOPLOSS_MARKET for filled qty
        alt SL Rejected by Exchange
            Bot->>Broker: Place immediate MARKET exit
            Bot->>Disk: Journal emergency exit (outcome: stop)
        end
    else PAPER Mode
        Bot->>Disk: Create ActivePosition (entryOrderId: PAPER, slOrderId: PAPER-SLM)
    end
```

Key safety guarantees:
- `tradeAttemptedDate` is persisted **before** placing the order, ensuring a failed/timed-out attempt still enforces the one-trade-per-day rule.
- If a `LIMIT` entry times out at 60s, the bot cancels it and re-reads `filledshares` so a late or partial fill is never left unprotected.
- If the exchange rejects the protective `STOPLOSS_MARKET` order, the bot immediately exits at `MARKET` and journals the trade rather than holding an unprotected position.

---

## 5. Active Position Management (`pollActivePositionLive`)

Polled every `15s` while `session.activePosition` is open:

1. **Exchange SL check (LIVE)**: Reads `pos.slOrderId` status first. If already `complete`, journals the trade as `stop` at the broker's `averageprice` (prevents missed stops if LTP recovered between polls).
2. **Step evaluation (`manageActivePositionStep`)**:
   - **Time exit (`>= 15:10 IST`)**: Cancels exchange SL (or journals if it already filled), places `MARKET` exit for `remainingQty`, journals as `time`.
   - **Stop-loss hit**: In PAPER mode (or if LTP breached `currentSl` in LIVE), cancels/verifies SL, exits at market if needed, journals as `stop`.
   - **Target 1 (`+5%` of capital)**: When `!pos.halfBooked` and unrealized P&L reaches `+5%` of `capitalAtEntry`:
     - Books `floor(initialQty / 2)` at `MARKET` (or LTP in PAPER), records `bookedPnlRupees` and `bookedTurnoverRupees`.
     - Moves SL to **breakeven** (`entryPrice`) and replaces the exchange `STOPLOSS_MARKET` for `remainingQty`.
     - If `remainingQty === 0` (e.g., `initialQty === 1`), closes the trade immediately.
   - **Runner SL trail (`SWING_TRAIL`)**: After `halfBooked`, if `runnerSlPolicy === 'SWING_TRAIL'`, trails `currentSl` to the previous closed 5-min candle's low (BUY) or high (SELL) when strictly tighter, replacing the exchange SL order.
   - **Target 2 (`+10%` of capital)**: When total P&L (booked + remaining) reaches `+10%` of `capitalAtEntry`, cancels SL, exits `remainingQty` at `MARKET`, and journals as `target2`.
3. **Manual Exit (`POST /api/trade/exit`)**: Acquires `withLock`, checks/cancels exchange SL, places `MARKET` exit for `remainingQty`, and journals with outcome `manual` and optional trader `lesson`.

---

## 6. Journal & Circuit Breakers (`trade_journal.csv`)

Every closed trade appends one row to `data/trade_journal.csv` via `closePositionToJournal` (net P&L = gross P&L − estimated charges `₹40 + 0.08% * total turnover`). `evaluateCircuitBreakers` reads this CSV as the single source of truth:

- **One trade per day**: `tradedToday` (`date === todayIst`) blocks new entries.
- **LIVE unlock**: Requires `paperTradeCount >= 20`.
- **Consecutive losing days**: `2+` consecutive losing **live** days (grouped by date) triggers `paperOnlyNextDay = true`.
- **Weekly loss halt**: Live P&L in the current ISO week `<= -6%` of capital triggers `weeklyHalt = true`.
- **Monthly loss halt**: Live P&L in the current `YYYY-MM` month `<= -10%` of capital triggers `monthlyHalt = true`.
