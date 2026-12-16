# SingleTrade — Intraday Discipline Desk

A desk for one intraday trade a day on NSE equities through Angel One SmartAPI.
It scans a watchlist for an opening-range breakout, sizes the trade to risk at most
3% of capital, places the entry with an exchange stop-loss, books half at +5% and the
rest at +10%, and squares off by 3:10 PM IST. Weekly and monthly loss limits apply,
and LIVE mode unlocks only after 20 paper trades.

## Run locally

Prerequisite: Node.js 22+.

1. `npm install`
2. Copy `.env.example` to `.env` and fill in the Angel One SmartAPI credentials:
   `ANGEL_API_KEY`, `ANGEL_CLIENT_ID`, `ANGEL_PIN`, `ANGEL_TOTP_SECRET`.
3. `npm run dev`, then open http://127.0.0.1:3000

For production, run `npm run build` and then `npm start`.

## Exposing the desk

The server listens on `127.0.0.1` only. To serve it on a network (for example Cloud Run),
set `HOST=0.0.0.0` **and** `DESK_PASSWORD`. Without the password the server refuses to start,
because anyone who reaches it could place live orders. The browser asks for the password
(any username works).

## Running it every day by itself

Set `AUTO_START=true` and the bot arms itself every weekday at 09:15 IST. It still applies
every rule. To keep it running 24x7, follow [DEPLOY.md](DEPLOY.md). Netlify and Vercel cannot run the bot loop.

## Data

Everything is stored in `data/` (gitignored):

- `trade_journal.csv`: one row per closed trade. The circuit breakers are computed from it.
- `agent_state.json`: session and open position. If it becomes unreadable, the server stops
  with an error instead of resetting it. Check your broker for open positions before you fix
  or delete it.
- `scripmaster.json`: Angel One's symbol-token file, refreshed daily.

## Checks

- `npm test`: unit tests for sizing, signals, circuit breakers and the journal CSV.
- `npm run lint`: TypeScript type check

Known review findings and their status are in [REVIEW.md](REVIEW.md).

> **Safety:** This software can interact with a brokerage account. Run PAPER mode first,
> independently verify broker order-type and API requirements, and do not enable LIVE trading
> without reviewing the strategy, controls, and applicable regulations.