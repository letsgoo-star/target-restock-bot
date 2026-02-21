# 🎯 Target Restock Notifier — Discord Bot

A Discord bot that pings your server when Pokemon cards and Funko Pops restock at your Target. Runs 24/7 on Railway (free).

---

## 🚀 Setup Guide (Step by Step)

### STEP 1 — Create Your Discord Bot

1. Go to **https://discord.com/developers/applications**
2. Click **"New Application"** → name it "Target Restock" → click Create
3. Click **"Bot"** on the left sidebar
4. Click **"Add Bot"** → confirm
5. Under **"Token"**, click **"Reset Token"** → copy the token and save it somewhere safe
6. Scroll down and enable:
   - ✅ **Server Members Intent**
   - ✅ **Message Content Intent**
7. Click **Save Changes**

---

### STEP 2 — Invite Bot to Your Server

1. Still in the Developer Portal, click **"OAuth2"** → **"URL Generator"**
2. Under **Scopes**, check: `bot` and `applications.commands`
3. Under **Bot Permissions**, check:
   - ✅ Manage Channels
   - ✅ Send Messages
   - ✅ Embed Links
   - ✅ Mention Everyone
   - ✅ Read Message History
4. Copy the generated URL at the bottom and open it in your browser
5. Select your server and click **Authorize**

---

### STEP 3 — Get Your Server ID

1. In Discord, go to **Settings → Advanced → Enable Developer Mode**
2. Right-click your server name in the sidebar
3. Click **"Copy Server ID"** — save this

---

### STEP 4 — Deploy to Railway (Free, 24/7)

1. Go to **https://railway.app** and sign up with GitHub
2. Click **"New Project"** → **"Deploy from GitHub repo"**
   - If you don't want to use GitHub: click **"Empty Project"** → then use Railway CLI (see below)
3. Connect your GitHub account and upload this folder as a repo
4. Once deployed, click your project → **"Variables"** tab
5. Add these environment variables:
   ```
   DISCORD_TOKEN     = (your bot token from Step 1)
   GUILD_ID          = (your server ID from Step 3)
   CHECK_INTERVAL_MINUTES = 30
   ```
6. Railway will automatically start your bot!

#### Alternative: Deploy via Railway CLI
```bash
npm install -g @railway/cli
railway login
railway init
railway up
railway variables set DISCORD_TOKEN=your_token_here
railway variables set GUILD_ID=your_guild_id_here
railway variables set CHECK_INTERVAL_MINUTES=30
```

---

### STEP 5 — Set Up Your Discord Server

In your Discord server, type these commands:

1. `/setup` — Creates the #pokemon-alerts and #funko-alerts channels
2. `/setstore Seattle` — Pick your nearest Target (replace Seattle with your city)
3. `/watch pokemon` — Choose Pokemon products to track
4. `/watch funko` — Choose Funko Pops to track
5. `/check` — Run your first stock check to test it!

---

## 📋 All Commands

| Command | Description |
|---------|-------------|
| `/help` | Show all commands |
| `/setup` | Create alert channels (Admin only) |
| `/setstore <city>` | Pick your Target store |
| `/store` | Show current store |
| `/watch <category>` | Add a product to watch |
| `/unwatch` | Stop watching a product |
| `/watchlist` | See everything being watched |
| `/check` | Force an immediate stock check |
| `/products [category]` | List all trackable products |
| `/addproduct <tcin> <name> <category>` | Add a custom product |

---

## ➕ Adding Custom Products

To track any Target product not on the default list:

1. Go to the product page on **target.com**
2. Look at the URL — find the number after `/A-`
   - Example: `target.com/p/pokemon/-/A-89515777` → TCIN is `89515777`
3. Use `/addproduct 89515777 "Product Name" pokemon`

---

## ❓ FAQ

**Q: How often does it check?**
Every 30 minutes by default. Change `CHECK_INTERVAL_MINUTES` in Railway variables.

**Q: Will it notify me even if I'm not online?**
Yes! The bot runs 24/7 on Railway. It will @everyone in the alert channel.

**Q: What if the bot goes down?**
Railway's free tier keeps it running. If it ever stops, re-deploy from your Railway dashboard.

**Q: Can multiple people use it?**
Yes! Anyone in your server gets the @everyone ping when something restocks.

---

## 🔧 Tech Stack
- **discord.js** v14 — Discord bot framework
- **node-cron** — Scheduled stock checks
- **node-fetch** — HTTP requests to Target's inventory API
- **Railway** — Free cloud hosting
