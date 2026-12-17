#!/usr/bin/env python3
"""One-trade-a-day intraday bot for Angel One SmartAPI (NSE equity, MIS).

PAPER mode by default (live prices, no real orders). --live places real orders,
and is allowed only after 20 paper trades in trade_journal.csv.

Fully automatic: scans a watchlist, takes the first valid setup, no approval prompt.

  python bot.py                         # paper, built-in watchlist
  python bot.py SBIN INFY TCS           # paper, your own list
  python bot.py --live                  # real money
"""
import argparse, csv, math, os, sys, time
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")
JOURNAL = "trade_journal.csv"
FIELDS = ["date", "mode", "symbol", "side", "entry", "exit", "qty", "sl", "t1", "t2", "pnl_rs", "pnl_pct", "outcome"]
MAX_RISK, T1_PCT, T2_PCT = 0.03, 0.05, 0.10
LEVERAGE = 5        # MIS margin Angel One gives on most NIFTY 50 stocks; broker rejects if short of margin
TICK = 0.05
PAPER_TRADES_BEFORE_LIVE = 20


def now(): return datetime.now(IST)
def at(h, m): return now().replace(hour=h, minute=m, second=0, microsecond=0)
def tick(p): return round(round(p / TICK) * TICK, 2)


def charges(turnover):
    # ponytail: rough round-trip estimate (brokerage+STT+exchange+GST); tune from your contract notes
    return 40 + 0.0008 * turnover


def size(capital, entry, sl):
    """Qty so that loss at SL + charges <= 3% of capital, capped by margin. 0 = skip."""
    risk_unit = abs(entry - sl)
    if risk_unit <= 0:
        return 0
    budget = MAX_RISK * capital
    qty = min(math.floor(budget / risk_unit), math.floor(capital * LEVERAGE / entry))
    while qty > 0 and qty * risk_unit + charges(2 * qty * entry) > budget:
        qty -= 1
    return qty


def ema(vals, n):
    k, e = 2 / (n + 1), vals[0]
    for v in vals[1:]:
        e = v * k + e * (1 - k)
    return e


def signal(c):
    """c = today's CLOSED 5-min candles [ts,o,h,l,c,v] from 9:15. Returns (side, sl) or None.
    Opening-range (first 15 min) breakout + volume + VWAP + EMA9/21 alignment."""
    if len(c) < 5:
        return None
    orh, orl = max(x[2] for x in c[:3]), min(x[3] for x in c[:3])
    vol = sum(x[5] for x in c)
    vwap = sum((x[2] + x[3] + x[4]) / 3 * x[5] for x in c) / vol if vol else 0
    closes = [x[4] for x in c]
    e9, e21 = ema(closes, 9), ema(closes, 21)
    last, prev = c[-1], c[-2]
    if last[5] <= sum(x[5] for x in c[:-1]) / (len(c) - 1):
        return None
    if last[4] > orh >= prev[4] and last[4] > vwap and e9 > e21:
        return "BUY", last[3]
    if last[4] < orl <= prev[4] and last[4] < vwap and e9 < e21:
        return "SELL", last[2]
    return None


def read_journal():
    if not os.path.exists(JOURNAL):
        return []
    with open(JOURNAL) as f:
        return list(csv.DictReader(f))


def write_journal(row):
    new = not os.path.exists(JOURNAL)
    with open(JOURNAL, "a", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        if new:
            w.writeheader()
        w.writerow(row)


def blocked(rows, capital, live):
    """Return a reason to stop, 'PAPER_ONLY', or None."""
    today = date.today()
    if any(r["date"] == str(today) for r in rows):
        return "Already traded today."
    if live and sum(r["mode"] == "paper" for r in rows) < PAPER_TRADES_BEFORE_LIVE:
        return f"Need {PAPER_TRADES_BEFORE_LIVE} paper trades before --live."
    real = [r for r in rows if r["mode"] == "live"]
    d = lambda r: date.fromisoformat(r["date"])
    week = sum(float(r["pnl_rs"]) for r in real if d(r).isocalendar()[:2] == today.isocalendar()[:2])
    month = sum(float(r["pnl_rs"]) for r in real if (d(r).year, d(r).month) == (today.year, today.month))
    if week <= -0.06 * capital:
        return "Down 6% this week. Stopped until Monday."
    if month <= -0.10 * capital:
        return "Down 10% this month. Stopped; review the journal."
    if len(real) >= 2 and all(float(r["pnl_rs"]) < 0 for r in real[-2:]):
        return "PAPER_ONLY"
    return None


class Broker:
    def __init__(self, api, exchange, symbol, token, live):
        self.api, self.ex, self.sym, self.token, self.live = api, exchange, symbol, token, live

    def ltp(self):
        return float(self.api.ltpData(self.ex, self.sym, self.token)["data"]["ltp"])

    def candles(self):
        r = self.api.getCandleData({
            "exchange": self.ex, "symboltoken": self.token, "interval": "FIVE_MINUTE",
            "fromdate": at(9, 15).strftime("%Y-%m-%d %H:%M"), "todate": now().strftime("%Y-%m-%d %H:%M")})
        rows = r.get("data") or []
        return [x for x in rows if datetime.fromisoformat(x[0]) + timedelta(minutes=5) <= now()]

    def order(self, side, qty, otype="MARKET", price=0, trigger=0):
        if not self.live:
            return "PAPER"
        try:
            return self.api.placeOrder({
                "variety": "STOPLOSS" if otype.startswith("STOPLOSS") else "NORMAL",
                "tradingsymbol": self.sym, "symboltoken": self.token, "exchange": self.ex,
                "transactiontype": side, "ordertype": otype, "producttype": "INTRADAY",
                "duration": "DAY", "price": str(price), "triggerprice": str(trigger), "quantity": str(qty)})
        except Exception as e:
            print("Order error:", e)
            return None

    def status(self, oid):
        if not self.live:
            return "complete"
        for o in self.api.orderBook().get("data") or []:
            if o["orderid"] == oid:
                return o["orderstatus"]
        return None

    def fill(self, oid):
        """Real average fill price from the order book (live); live LTP in paper mode."""
        if self.live:
            for _ in range(5):
                for o in self.api.orderBook().get("data") or []:
                    if o["orderid"] == oid and o["orderstatus"] == "complete":
                        return float(o["averageprice"])
                time.sleep(1)
        return self.ltp()

    def cancel(self, oid, variety):
        if self.live and oid:
            try:
                self.api.cancelOrder(oid, variety)
            except Exception as e:
                print("Cancel error:", e)


SCRIP_URL = "https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json"
WATCHLIST = ["RELIANCE", "HDFCBANK", "ICICIBANK", "INFY", "TCS", "SBIN", "AXISBANK",
             "KOTAKBANK", "LT", "ITC", "BHARTIARTL", "BAJFINANCE", "MARUTI", "HINDUNILVR", "SUNPHARMA"]


def tokens(symbols):
    """Map NSE symbols (RELIANCE or RELIANCE-EQ) to SmartAPI tokens via the free scrip master, cached daily."""
    import json, requests          # requests ships its own CA certs (macOS python.org builds don't)
    path = "scripmaster.json"
    if not os.path.exists(path) or date.fromtimestamp(os.path.getmtime(path)) != date.today():
        r = requests.get(SCRIP_URL, timeout=60)
        r.raise_for_status()
        open(path, "wb").write(r.content)
    want = {s if s.endswith("-EQ") else s + "-EQ" for s in symbols}
    with open(path) as f:
        found = {x["symbol"]: x["token"] for x in json.load(f) if x["exch_seg"] == "NSE" and x["symbol"] in want}
    for s in sorted(want - found.keys()):
        print("Not found, skipping:", s)
    if not found:
        sys.exit("No valid symbols to watch.")
    return found


def login():
    from SmartApi import SmartConnect
    import pyotp
    api = SmartConnect(api_key=os.environ["ANGEL_API_KEY"])
    s = api.generateSession(os.environ["ANGEL_CLIENT_ID"], os.environ["ANGEL_PIN"],
                            pyotp.TOTP(os.environ["ANGEL_TOTP_SECRET"]).now())
    if not s or not s.get("status"):
        sys.exit(f"Login failed: {s and s.get('message')}")
    return api


def run(args):
    api = login()
    capital = float(api.rmsLimit()["data"]["net"])
    why = blocked(read_journal(), capital, args.live)
    if why == "PAPER_ONLY":
        print("2 losing live days in a row: paper only today.")
        args.live = False
    elif why:
        sys.exit(why)
    mode = "live" if args.live else "paper"
    brokers = [Broker(api, "NSE", s, t, args.live) for s, t in tokens(args.symbols).items()]
    print(f"[{mode.upper()}] capital ₹{capital:,.0f}  max loss ₹{MAX_RISK * capital:,.0f}  "
          f"watching {len(brokers)} stocks")

    while now() < at(9, 30):
        time.sleep(20)
    pick = None
    while not pick and now() < at(13, 30):
        for b in brokers:              # first stock with a valid setup and a size that fits wins
            sig = signal(b.candles())
            time.sleep(0.4)            # stay under SmartAPI's candle-data rate limit
            if sig:
                entry = b.ltp()
                qty = size(capital, entry, tick(sig[1]))
                if qty >= 1:
                    pick = b, sig, entry, qty
                    break
        else:
            time.sleep(60)
    if not pick:
        sys.exit("No setup by 1:30 PM. No trade today.")

    b, sig, entry, qty = pick
    side, sl = sig[0], tick(sig[1])
    d = 1 if side == "BUY" else -1
    t1, t2 = tick(entry + d * T1_PCT * capital / qty), tick(entry + d * T2_PCT * capital / qty)
    print(f"\n{now():%H:%M} AUTO {side} {b.sym} x{qty} @ ~{entry}  SL {sl} "
          f"(risk ₹{qty * abs(entry - sl):,.0f})  T1 {t1}  T2 {t2}")

    # entry: marketable limit, wait up to 60s for the fill
    px = b.ltp()
    eid = b.order(side, qty, "LIMIT", tick(px * (1 + d * 0.002)))
    for _ in range(12):
        if b.status(eid) == "complete":
            break
        time.sleep(5)
    else:
        b.cancel(eid, "NORMAL")
        sys.exit("Entry not filled. Cancelled. Done for today.")
    entry, exit_side, rem, realized, booked = b.fill(eid), ("SELL" if d == 1 else "BUY"), qty, 0.0, False
    last_exit = entry

    def close(q):                      # market exit, returns real fill price
        return b.fill(b.order(exit_side, q))

    def protect(stop, q):
        oid = b.order(exit_side, q, "STOPLOSS_MARKET", trigger=stop)
        if not oid:
            b.order(exit_side, q)
            sys.exit("SL order failed. Exited at market.")
        return oid

    slid = protect(sl, rem)
    outcome = "time"
    while rem:
        p = b.ltp()
        if (sl - p) * d >= 0:                      # stop hit
            time.sleep(3)
            if b.status(slid) == "complete":
                last_exit = b.fill(slid)
            else:
                b.cancel(slid, "STOPLOSS"); last_exit = close(rem)
            realized += (last_exit - entry) * d * rem; rem = 0; outcome = "stop"
        elif (p - t2) * d >= 0 or now() >= at(15, 10):
            b.cancel(slid, "STOPLOSS"); last_exit = close(rem)
            realized += (last_exit - entry) * d * rem; rem = 0
            outcome = "target2" if (p - t2) * d >= 0 else "time"
        elif not booked and (p - t1) * d >= 0:     # book half, stop to breakeven
            half = rem // 2
            b.cancel(slid, "STOPLOSS")
            if half:
                px = close(half); realized += (px - entry) * d * half; rem -= half
            sl, booked = entry, True
            slid = protect(sl, rem)
            # ponytail: breakeven stop only; add 5-min swing trailing if journal shows giveback
        time.sleep(15)

    write_journal({"date": str(date.today()), "mode": mode, "symbol": b.sym, "side": side,
                   "entry": entry, "exit": last_exit, "qty": qty, "sl": sig[1], "t1": t1, "t2": t2,
                   "pnl_rs": round(realized, 2), "pnl_pct": round(100 * realized / capital, 2), "outcome": outcome})
    print(f"Done: {outcome}  P&L ₹{realized:,.0f} ({100 * realized / capital:.2f}%) before charges")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("symbols", nargs="*", default=WATCHLIST, help="NSE symbols to scan (default: built-in list)")
    ap.add_argument("--live", action="store_true")
    run(ap.parse_args())
