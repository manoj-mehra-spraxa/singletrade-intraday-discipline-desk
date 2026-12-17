#!/usr/bin/env python3
"""One-trade-a-day intraday bot for Angel One SmartAPI (NSE equity, MIS).

PAPER mode by default (live prices, no real orders). --live places real orders,
and is allowed only after 20 paper trades in trade_journal.csv.

  python bot.py SBIN-EQ 3045            # paper
  python bot.py SBIN-EQ 3045 --live     # real money
  python bot.py --selftest              # check sizing/signal logic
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

    def cancel(self, oid, variety):
        if self.live and oid:
            try:
                self.api.cancelOrder(oid, variety)
            except Exception as e:
                print("Cancel error:", e)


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
    b = Broker(api, args.exchange, args.symbol, args.token, args.live)
    print(f"[{mode.upper()}] capital ₹{capital:,.0f}  max loss ₹{MAX_RISK * capital:,.0f}")

    while now() < at(9, 30):
        time.sleep(20)
    sig = None
    while now() < at(13, 30):
        sig = signal(b.candles())
        if sig:
            break
        time.sleep(60)
    if not sig:
        sys.exit("No setup by 1:30 PM. No trade today.")

    side, sl = sig
    sl, entry = tick(sl), b.ltp()
    qty = size(capital, entry, sl)
    if qty < 1:
        sys.exit("Stop too wide for the account. No trade today.")
    d = 1 if side == "BUY" else -1
    t1, t2 = tick(entry + d * T1_PCT * capital / qty), tick(entry + d * T2_PCT * capital / qty)
    print(f"\nInstrument : {args.symbol}\nDirection  : {side}\nEntry      : ~{entry}\n"
          f"Stop-loss  : {sl}  (risk ₹{qty * abs(entry - sl):,.0f})\nTarget 1   : {t1}\nTarget 2   : {t2}\nQuantity   : {qty}")
    if input("Confirm? YES / NO: ").strip() != "YES":
        sys.exit("Declined. Done for today.")
    if abs(b.ltp() - entry) > abs(entry - sl) / 2:
        sys.exit("Price moved too far while waiting. Skipping.")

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
    entry, exit_side, rem, realized, booked = px, ("SELL" if d == 1 else "BUY"), qty, 0.0, False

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
            if b.status(slid) != "complete":
                b.cancel(slid, "STOPLOSS"); b.order(exit_side, rem)
            realized += (sl - entry) * d * rem; rem = 0; outcome = "stop"
        elif (p - t2) * d >= 0 or now() >= at(15, 10):
            b.cancel(slid, "STOPLOSS"); b.order(exit_side, rem)
            realized += (p - entry) * d * rem; rem = 0
            outcome = "target2" if (p - t2) * d >= 0 else "time"
        elif not booked and (p - t1) * d >= 0:     # book half, stop to breakeven
            half = rem // 2
            b.cancel(slid, "STOPLOSS")
            if half:
                b.order(exit_side, half); realized += (p - entry) * d * half; rem -= half
            sl, booked = entry, True
            slid = protect(sl, rem)
            # ponytail: breakeven stop only; add 5-min swing trailing if journal shows giveback
        time.sleep(15)

    write_journal({"date": str(date.today()), "mode": mode, "symbol": args.symbol, "side": side,
                   "entry": entry, "exit": "", "qty": qty, "sl": sig[1], "t1": t1, "t2": t2,
                   "pnl_rs": round(realized, 2), "pnl_pct": round(100 * realized / capital, 2), "outcome": outcome})
    print(f"Done: {outcome}  P&L ≈ ₹{realized:,.0f} ({100 * realized / capital:.2f}%) before charges")


def selftest():
    q = size(100_000, 500, 495)
    assert q > 0 and q * 5 + charges(2 * q * 500) <= 3000 and q * 500 <= 500_000, q
    assert size(100_000, 500, 500) == 0
    assert size(1_000, 500, 400) == 0                       # stop too wide
    base = [["t", 100, 101, 99, 100, 1000]] * 3 + [["t", 100, 100.8, 99.5, 100.5, 1000]]
    assert signal(base + [["t", 100.5, 102, 100.4, 101.8, 5000]]) == ("BUY", 100.4)
    assert signal(base + [["t", 100.5, 102, 100.4, 101.8, 500]]) is None   # weak volume
    print("selftest ok")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("symbol", nargs="?", help="e.g. SBIN-EQ")
    ap.add_argument("token", nargs="?", help="symbol token, e.g. 3045")
    ap.add_argument("--exchange", default="NSE")
    ap.add_argument("--live", action="store_true")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        selftest()
    elif a.symbol and a.token:
        run(a)
    else:
        ap.error("give SYMBOL and TOKEN, or --selftest")
