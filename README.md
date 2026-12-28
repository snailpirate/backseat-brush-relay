# Backseat Brush — Hosted WebSocket Relay Server

This lightweight Node.js server lets **any** Steam player host a room from Unity while their friends (and Twitch chat) join for free from anywhere in the world on any phone or browser — **zero port-forwarding, zero `.bat` files**.

You do **not** need a custom domain to start! Render, Railway, and Fly.io all give you a permanent `https://...` URL immediately. When you buy a domain later (e.g. `backseatbrush.com`), just attach it in your host dashboard and update `Assets/StreamingAssets/relay_config.json`.

---

## Option 1: Deploy to Render or Railway (5 Minutes, No CLI Needed)

1. Create a GitHub repo containing the contents of this `RelayServer/` folder (make sure `public/index.html` is included — run `Sync_WebClient.bat` anytime you edit the phone UI).
2. Sign in to **[render.com](https://render.com)** (or **[railway.app](https://railway.app)**) → **New Web Service** → connect that repo.
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Plan:** Free tier for playtesting, or Starter (\$5–\$7/mo) for always-on zero-sleep launch!
3. Copy your live HTTPS URL (for example: `https://backseat-brush-relay.onrender.com`).
4. Open `Assets/StreamingAssets/relay_config.json` in your Unity project and paste it in:
   ```json
   {
     "relayBaseUrl": "https://backseat-brush-relay.onrender.com",
     "enabled": true
   }
   ```
5. Hit **Play** in Unity! The Lobby QR code and join URL will automatically switch to your hosted relay URL, and anyone in the world can join instantly with the 4-letter code.

---

## Adding Your Custom Domain Later (e.g., `backseatbrush.com`)

1. Buy `backseatbrush.com` on Cloudflare Registrar or Porkbun (~\$10/yr).
2. In Render / Railway → **Settings → Custom Domains** → add `backseatbrush.com` and copy the DNS record into Cloudflare/Porkbun.
3. Update `Assets/StreamingAssets/relay_config.json`:
   ```json
   {
     "relayBaseUrl": "https://backseatbrush.com",
     "enabled": true
   }
   ```
4. Rebuild your Steam `.exe` — done!

---

## Local Test (Optional, Before Deploying)

```bash
cd RelayServer
npm install
npm start
```
Then set `"relayBaseUrl": "http://localhost:8080"` in `Assets/StreamingAssets/relay_config.json` and hit Play in Unity to test the relay end-to-end on your own PC!
