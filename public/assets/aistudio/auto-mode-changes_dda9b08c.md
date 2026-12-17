# Auto Mode: Changes to the Existing Setup

These changes apply on top of [angel-one-trading-prompt.md](angel-one-trading-prompt.md). Anything not listed here stays the same.

## What changed

| Area | Before | Now |
|------|--------|-----|
| Stock selection | You passed one symbol and its token (`SBIN-EQ 3045`) | The bot scans a watchlist of 15 liquid NIFTY 50 stocks and takes the **first** one that shows a valid setup |
| Symbol tokens | You looked them up by hand | Looked up automatically from Angel One's free scrip master file (cached in `scripmaster.json`, refreshed daily) |
| Approval | The bot waited for you to type `YES` | **No approval.** The bot places the trade as soon as the setup and position size check out |
| Stop too wide | The day ended with no trade | The bot skips that stock and keeps scanning the others |

**These rules are unchanged:** one trade per day, a 3% maximum loss, booking half at +5% and the rest at +10%, a stop-loss order right after entry, no new entries after 1:30 PM, everything closed by 3:10 PM, the weekly and monthly loss limits, and 20 paper trades before `--live` is allowed.

## Data: everything comes from the live market

The bot has no dummy, sample or hard-coded market data. Every number it trades on comes from Angel One at run time:

| Data | Live source (SmartAPI) |
|------|------------------------|
| Account capital | `rmsLimit()`: your actual available funds at login |
| Symbol tokens | Angel One's scrip master file, downloaded fresh each day |
| 5-min candles (opening range, VWAP, EMA, volume) | `getCandleData()` for today's session, closed candles only |
| Current price | `ltpData()`, checked every 15 seconds while a trade is open |
| Entry and exit prices (live mode) | `orderBook()`: the **actual average fill price** of each order |
| P&L in the journal | Calculated from those real fill prices |

The built-in self-test that used made-up candles has been **removed**.

**Paper mode uses the same live data.** It reads the same live candles and prices and makes the same decisions. The only difference is that it doesn't send orders. It records each trade at the live price at that moment. The one number that isn't from Angel One is the charges buffer used in position sizing, an estimate of about ₹40 + 0.08% of turnover. Adjust it in `charges()` to match your contract notes.

## How to run

```bash
source .venv/bin/activate
python bot.py                     # paper mode, built-in watchlist
python bot.py SBIN INFY TCS       # paper mode, your own watchlist
python bot.py --live              # real money (after 20 paper trades)
```

Start it **before 9:30 AM** and leave the terminal open until the trade closes or 3:10 PM. If the Mac goes to sleep, the bot stops checking prices, but the stop-loss order already sits at the exchange.

Keep the Mac awake for the session:
```bash
caffeinate -i python bot.py --live
```

## Built-in watchlist

RELIANCE, HDFCBANK, ICICIBANK, INFY, TCS, SBIN, AXISBANK, KOTAKBANK, LT, ITC, BHARTIARTL, BAJFINANCE, MARUTI, HINDUNILVR, SUNPHARMA

To change it, edit `WATCHLIST` in [bot.py](bot.py) or pass symbols on the command line.

## Changes to the AI prompt (if you use an AI agent instead of bot.py)

In `angel-one-trading-prompt.md`, make these replacements.

**Hard rule 10.** Replace it with:
> | 10 | **Trade automatically.** Do not ask for approval. Once a setup meets every criterion and the position size fits the 3% rule, place the order immediately and report it afterwards. |

**Daily workflow, step 2 (Watchlist).** Replace it with:
> Scan this watchlist every minute from 9:30 AM: RELIANCE, HDFCBANK, ICICIBANK, INFY, TCS, SBIN, AXISBANK, KOTAKBANK, LT, ITC, BHARTIARTL, BAJFINANCE, MARUTI, HINDUNILVR, SUNPHARMA. Take the first stock that meets every setup criterion. If its stop is too wide for the 3% rule, skip it and keep scanning.

**Daily workflow, step 4 (Trade plan).** Replace it with:
> Log the trade plan (instrument, direction, entry, stop-loss, targets, quantity, reason) to the journal and the console, then go straight to execution. Do not wait for a reply.

**Daily workflow, step 5 (Execution).** Change "after my YES" to "as soon as the setup is confirmed".

## Risk of running without approval

Without your approval, nothing catches a bad signal, a stale price or a data glitch before the order goes in. The 3% stop-loss still limits how much one day can cost. Run at least the 20 paper trades and read the journal before you switch to `--live`.
