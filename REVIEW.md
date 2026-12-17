# Code Review — SingleTrade Intraday Discipline Desk

Reviewed: 2026-12-16 · Scope: `server.ts`, `src/lib/*`, `src/App.tsx`, config.
Unit tests: 5/5 pass (`node --experimental-strip-types --test src/lib/tradingRules.test.ts`).

The pure logic in `src/lib` (sizing, signal, circuit breakers, CSV) is in good shape and tested.
The risk lives in `server.ts`: order orchestration and state handling against a real broker
account. Fix the **Critical** items before switching to LIVE.

---

## Critical — can lose real money or break the one-trade rule

> **Status (2026-12-16): C1–C8 fixed in `server.ts`.** Type-check clean, unit tests 5/5.
> Smoke-tested against a fake SmartAPI: C1 (refuses `0.0.0.0` without password; 401/200),
> C2 (concurrent writes), C3 (SL filled while LTP recovered → journaled at fill),
> C4 (market leg rejected → SL re-placed), C8 (corrupt file → 500, file untouched).
> C5, C6 and C7 are reviewed but not exercised end-to-end.

### C1. No authentication; server listens on `0.0.0.0`
`server.ts:1297` binds to all interfaces and no route checks who is calling.
Anyone who can reach port 3000 can `POST /api/mode {"requestedMode":"LIVE","confirmationText":"GO LIVE"}`,
then `/api/bot/start` or `/api/trade/exit`, using the broker credentials on the server.
**Fix:** bind to `127.0.0.1`, or require a shared secret header (`DESK_TOKEN` env) on every `/api/*` route.

### C2. Routes and the background loop race on the same state
`autoLoopBusy` (`server.ts:800`) only guards the loop. `/api/trade/exit`, `/api/bot/stop` and
`/api/bot/scan-once` each `loadStore()` → await network → `saveStore()` with no lock.
- Manual exit while the loop is closing the same position → **two MARKET exit orders** in LIVE,
  which leaves a reversed open position, plus a duplicate journal row.
- `executePickedTrade` can take 60s+ (fill polling). A `/api/bot/stop` during that window is
  silently overwritten when the loop saves its stale `store` copy.

**Fix:** one async mutex (a promise chain is enough) around every handler that reads and writes the store or places orders, including `runAutoBackgroundCycle`.

### C3. SL filled at the exchange but the bot never notices
`pollActivePositionLive` only decides "SL hit" from the LTP it polls every 15s (`tradingRules.ts:317`).
If the exchange SL-M fills and price recovers before the next poll, the bot still thinks the position is open.
The next cancel (trail, half-book or 15:10 exit) throws because the order is already complete, the cycle
fails, and the trade is **never journaled**. `tradedToday` comes from the journal, so the bot can
be restarted and trade again the same day.
**Fix:** at the start of each poll in LIVE, read `pos.slOrderId` status from the order book. If it is `complete`, journal it as a stop at its `averageprice`.

### C4. SL cancelled before the new SL exists (half-book and trail)
`server.ts:757-774` and `:780-785`: cancel SL → market-sell half → place new SL.
- If `closeMarket` throws, the position has **no exchange SL** and `pos.slOrderId` still points
  to the cancelled order. Every later cycle fails on cancelling it, so the position stays unprotected until 15:10 and is never closed by the bot.
- If `placeSlProtect` fails, it market-exits the remainder and then throws. The position is
  flat at the broker but still `activePosition` in the store, and it is never journaled.

**Fix:** catch failures inside each step. After any exit, call `closePositionToJournal`. Never leave `slOrderId` pointing at a cancelled order. For the trail, consider Angel's `modifyOrder` instead of cancel + replace.

### C5. Entry timeout can leave an unprotected position
`server.ts:398-419`: after 12 polls it cancels and returns `DONE_TODAY`. If the order filled
(fully or partly) between the last status check and the cancel, the position is open with **no SL**
and nothing tracks it. Partial fills are never handled: status stays `open` and the partial quantity is orphaned.
**Fix:** after the cancel, re-read the order (`filledshares`). If anything filled, continue with that quantity: place the SL and create `activePosition`.

### C6. Exits without a journal row bypass "one trade per day"
`tradedToday` (`tradingRules.ts:226`) looks only at the journal. These paths end the day with no row:
- SL rejected → emergency market exit (`server.ts:446-465`): a real round trip, P&L not recorded,
  **not counted toward weekly/monthly loss limits**.
- Entry not filled (`:408-418`): defensible, but `/api/bot/start` happily re-arms afterwards.

**Fix:** journal the emergency exit (outcome `stop`). Persist a `tradeAttemptedDate` in the session and block `/api/bot/start` on it.

### C7. Entry SL can end up on the wrong side of the price
The signal SL is the breakout candle's low/high, and entry uses a fresh LTP (`server.ts:367`).
If price has already moved back through the SL, `botSize` uses `abs(entry - sl)`, so the qty is still positive.
The bot then BUYs with a stop above the market: the SL-M triggers at once or is rejected (→ C6).
**Fix:** in `executePickedTrade`, skip when `(px - sl) * d <= 0`.

### C8. A corrupt state file wipes the open position
`saveStore` writes the file in place (`server.ts:202`). A crash mid-write leaves invalid JSON. `loadStore`'s
`catch` (`:193-196`) then **overwrites it with a fresh store**, dropping `activePosition`.
A live position is then open at the broker with no management.
**Fix:** write to `agent_state.json.tmp` and then `fs.renameSync` it (atomic). On a parse error, refuse to start instead of resetting.

---

## Important

> **Status (2026-12-16): I1–I7 fixed.** Unit tests 7/7 (two new: CSV newline, losing days).
> Smoke-tested against the fake SmartAPI: I1 (one symbol's candle fetch fails → scan continues,
> Auto Mode stays on), I5 (expired JWT → one re-login, call retried, later calls reuse it),
> I7 (half-book records exit turnover). I2 was covered by the C3/C4 rewrite. I4 is reviewed only.

| # | Where | Issue | Fix |
|---|-------|-------|-----|
| I1 | `server.ts:531-546` | One failed candle fetch throws out of the scan. The catch at `:867` sets `autoRunning=false`, so one flaky symbol stops Auto Mode for the day. | Wrap each symbol in try/catch, record it in `scanNote`, and continue. |
| I2 | `server.ts:713-718` | SL path in LIVE: status checked once after 3s, then cancel. If the SL completes in between, the cancel throws and the next cycles repeat that forever. | Same order-book check as C3, then re-check after a failed cancel. |
| I3 | `tradingRules.ts:380` + `:437` | `csvEscape` quotes newlines, but `parseJournalCsv` splits on `\n` first. A manual-exit lesson with a newline corrupts the journal and shifts columns. | Replace `\r?\n` with a space in `csvEscape`. |
| I4 | `server.ts:997`, `:887` | `/api/mode` checks circuit breakers with `capital ?? 0`, so `weeklyHalt`/`monthlyHalt` are always false before the first RMS fetch. `/api/bot/start` re-checks, so this is UI-misleading rather than exploitable. | Use the last known capital, or fetch RMS. |
| I5 | `server.ts:205-218` | JWT reused for 4h and never re-logged in on a 401/expired token. The error stops Auto Mode, and an open position goes unmanaged until someone clicks. | On an auth error, `ensureSmartApiSession(true)` and retry once. |
| I6 | `tradingRules.ts:232-239` | `consecutiveLiveLosingDays` counts losing **trades**, not days. Harmless while the one-trade rule holds, but wrong once C6 lets extra trades in. | Group by date. |
| I7 | `server.ts:264-266` | Journal charges use `initialQty * exitPrice` for the exit turnover and ignore the half booked at T1. | Track the exit turnover per fill. |

## Minor / hygiene

> **Status (2026-12-16): fixed**, except the static-IP item. That one is a broker-account
> check, not a code change. `npm install` works without flags, `npm test` passes 8/8,
> and `npm run build && npm start` serves the page and the API.

- **`npm install` fails** with ERESOLVE: `esbuild ^0.25` conflicts with vite 8's optional peer `^0.27 || ^0.28`. Bump esbuild, or drop it (vite bundles its own).

- **README is stale:** it tells you to set `GEMINI_API_KEY`. `@google/genai` is never imported; remove it and document the `ANGEL_*` vars.
- **`npm start` = `node server.ts`** fails on Node 22.13 (no type stripping by default). Use `tsx server.ts`. Also, `server.ts` imports `vite` at the top even in production.
- **No `test` script:** add `"test": "node --experimental-strip-types --test src/lib/*.test.ts"`.
- **Journal ids:** `closePositionToJournal` uses `trd-<ts>`, but `parseJournalCsv` regenerates `row-N-…`, so `lastClosedTradeId` never matches a reloaded row.
- **CSV export:** a lesson starting with `=`, `+`, `-` or `@` gets evaluated by Excel. Prefix it with `'`.
- **`data/scripmaster.json` is 0 bytes** while `agent_state.json` says 15 tokens are resolved. Stale state was shipped in `data/`; consider gitignoring `data/`.
- **Static IP:** `X-ClientPublicIP: 127.0.0.1` (`smartApiClient.ts:77`). Check Angel One's current requirement for registered static IPs on order APIs before going LIVE.

## Not covered by tests
Everything in `server.ts`, and nothing mocks SmartAPI. Most findings above could be covered by one test that drives `pollActivePositionLive` / `executePickedTrade` against a stubbed `smartApiClient` (C3, C4, C5, C7).

## Suggested order
C1 → C2 → C8 → C7 → C3/I2 → C4 → C5 → C6 → I1 → rest.
