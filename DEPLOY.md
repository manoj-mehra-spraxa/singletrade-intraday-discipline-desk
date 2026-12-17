# Deploy: Railway pe 24x7

## Setup kaisa hoga

```
Railway (24x7)
  └─ server.ts  →  bot loop + API + dashboard, sab ek hi URL pe
                   https://<aapka-app>.up.railway.app
```

- Bot Railway pe hamesha chalta rahega.
- Dashboard dekhne ke liye bas Railway ka URL kholo, phone se bhi chalega. Browser password maangega (`DESK_PASSWORD`).
- Vercel/Netlify ki zaroorat nahi hai, kyunki backend khud dashboard serve karta hai. (Neeche FAQ dekho.)

## Kharcha

| Kya | Plan | Kitna |
|---|---|---|
| PAPER mode | Railway Hobby | ~$5/month |
| LIVE orders (static IP chahiye) | Railway Pro | ~$20/month |

Angel One sirf registered **static IP** se aaye orders leta hai. Railway pe static IP sirf **Pro** plan mein milta hai. Login, LTP aur candles kisi bhi IP se chalte hain, isliye PAPER mode Hobby pe theek chalega.

---

## Steps

### 1. Code GitHub pe daalo

Private repo banao aur code push karo. `.env` aur `data/` ko push **mat** karna.

### 2. Railway pe project banao

1. https://railway.com pe login karo, phir **New Project → Deploy from GitHub repo** chuno aur apna repo select karo.
2. Railway khud `npm run build` aur `npm start` chala dega.
3. Service **Settings → Region** mein Singapore ya jo bhi region India ke sabse paas ho, wo chuno.

### 3. Variables daalo

Service → **Variables** mein ye daalo:

```
ANGEL_API_KEY=...
ANGEL_CLIENT_ID=...
ANGEL_PIN=...
ANGEL_TOTP_SECRET=...
HOST=0.0.0.0
PORT=3000
DESK_PASSWORD=<lamba strong password>
AUTO_START=true
```

Keep-alive (optional): server khud har `KEEPALIVE_SECONDS` (default 300) pe apne public URL ka `/api/health` ping karta hai, taaki Railway service ko sleep na kare. Railway `RAILWAY_PUBLIC_DOMAIN` khud set karta hai, kuch daalna nahi padta. Custom domain ho to `KEEPALIVE_URL=https://...` daalo. `/api/health` bina password ke khulta hai aur sirf `{ ok, uptimeSeconds }` deta hai.

`DESK_PASSWORD` ke bina server start hi nahi hoga. Ye safety ke liye hai, kyunki URL public hota hai.

### 4. `data/` ke liye Volume (zaroori)

Railway ka disk har deploy pe reset ho jaata hai. Journal aur open position ki state `data/` mein rehti hai, isliye:

Service → **Settings → Volumes → Add Volume**, mount path: **`/app/data`**

### 5. URL banao

Service → **Settings → Networking → Generate Domain** karo. Jo URL mile, use browser mein kholo, password daalo, aur dashboard aa jaayega.

### 6. LIVE ke liye: static IP (Pro plan)

1. Railway ko Pro plan pe upgrade karo.
2. Service → **Settings → Networking → Static Outbound IPs** enable karo, phir redeploy karo.
3. Jo IP dikhe, use https://smartapi.angelone.in pe apni app ke **static IP** field mein daalo.

---

## Roz kya hota hai (apne aap)

| Time (IST) | Kya hota hai |
|---|---|
| 09:15 (Mon–Fri) | Bot khud arm hota hai: login, capital, rules check |
| 09:30–13:30 | Har minute scan hota hai, pehle valid setup pe entry |
| Position open ho tab | Har 15 second check: SL, half-book, trail, target |
| 15:10 | Square-off |

Agar aap **Stop** dabao ya koi rule block kare, toh bot us din dobara arm nahi hoga.

## Update

GitHub pe push karo, Railway khud redeploy kar dega.
**Market hours (09:15–15:30) mein push mat karo.** Redeploy hone par server restart hota hai.

## Backup

Railway dashboard se Volume ka backup lo, ya hafte mein ek baar dashboard ke Journal tab se CSV download kar lo.

---

## FAQ

**Vercel/Netlify pe dashboard alag se kyun nahi?**
Railway URL pe dashboard pehle se milta hai. Alag frontend lagane ke liye code mein CORS aur login ka badlaav karna padega, aur usse kuch extra nahi milta.

**Vercel/Netlify pe bot kyun nahi chal sakta?**
Wo serverless hain. Function thodi der chalta hai aur band ho jaata hai, disk reset ho jaati hai, aur static IP nahi milta. Bot ko 24x7 loop chahiye.

**Render free tier?**
15 minute idle rehne pe so jaata hai, isliye 24x7 bot ke liye kaam ka nahi.

---

## LIVE se pehle

1. **Order types:** Angel One ke 1 April 2026 wale notice ke hisaab se algo mein MARKET/IOC orders allowed nahi ho sakte. Bot exit ke liye MARKET aur SL ke liye STOPLOSS_MARKET use karta hai. **Pehle Angel One se confirm karo**, warna exits fail ho sakte hain.
2. **Pehle PAPER chalao:** LIVE unlock hone ke liye journal mein 20 paper trades chahiye. Kuch hafte dekho ki roz sab apne aap theek chal raha hai.
