# 🍁 Leafs Ticket Draft

A draft room for splitting Toronto Maple Leafs season-ticket games between partners. Everyone drafts from their own device, wherever they are.

## Documentation
- [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) — how to use the app (for the partners)
- [`docs/WALKTHROUGH.md`](docs/WALKTHROUGH.md) — script for introducing the app, screen by screen
- [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md) — full build specification (hand this to an AI coding assistant to rebuild the app)
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — plain-language overview of how the app is built and how data is managed

These are kept in sync with the code — see `CLAUDE.md`.

## Features
- **Draft board**: home games in columns by month/year (or playoff round), in each opponent's team colours, with the ticket price for the pair of seats (as in the Ticket Tracker). Preseason games carry a `PRE` tag and playoff games a `PO` tag.
- **Filters**: opponent, day of week (multi-select), game type, free-text search, and **Show** chips — Available, My games, Taken by others — which combine (e.g. Available + My games, or My games + Taken by others for every selected game).
- **Who's in the draft room**: the board shows which partners have it open right now.
- **Time outs**: any partner in the draft can call one — the clock stops and picks are blocked (the board stays browsable) until the caller calls time in, a commissioner ends it, or the limit (default 3 minutes, set by the commissioner) runs out.
- **Automatic reminders**: per draft, email whoever is on the clock every N minutes/hours (up to 3 per pick); on by default (12 h) for email drafts, off for live drafts.
- **Backup commissioners**: promote any number of partners to commissioner; at least one is always kept.
- **Count-up clock**: records how long every pick took. After a configurable warning time (default **2:00**), the clock turns red and the partner on the clock hears a beep. There is **no time limit**. The clock can be paused, and restarts automatically when the next pick is made; the commissioner can undo the last pick or draft on someone's behalf.
- **Two kinds of draft**
  - **Season draft**: preseason + regular season. Each pick takes the **pair** of seats. The order is snake (or linear), and leftover games go to the first picks in the order.
  - **Playoff draft**: run separately, closer to the playoffs. Games are picked by **round and game number** (home ice: games 1, 2, 5, 7; otherwise 3, 4, 6), and each playoff draft covers the rounds you choose — e.g. rounds 1–3 first, then the Final. Rounds 1–3 are picked as pairs; the Final (round 4) one seat at a time. Dates and opponents can be filled in later (**Games…** on the board). When a season already has a playoff draft, the next one can **reuse its order or draw a new random order**. Each pick takes **one seat**, so two partners can end up at the same game (one partner may take both seats if both are still open on their turn). The order is **drawn at random by the app** when the draft is created, so it can't be re-rolled. Games can be added as they're scheduled (opponent can be `TBD`).
- **Live or by email**: a live draft updates instantly for everyone. An email draft sends a "you're on the clock" message after each pick, and anyone can re-send a reminder (✉ button). The home page shows who's on the clock and for how long.
- **Trades**: once a draft is complete, any partner can propose a trade (games for games, or a one-sided give or request) with a message. The other partner accepts or declines, and the proposer can withdraw. Games already played can't be traded. Trades update current holdings; the original draft results are preserved.
- **History**: every draft is kept, with the draft order, each partner's holdings, dollar value and pick-time stats, a results-by-round grid, and a timestamped pick log. Past drafts can be imported from a spreadsheet.
- **Excel export**: anyone can download completed drafts — any or all years — as an `.xlsx` workbook (History → **Export to Excel**, or **Export to Excel** on a draft's results page): a Summary sheet, an All picks sheet ready for sorting/filtering/pivot tables, and optionally one sheet per draft.
- **Accounts & profiles**: invite-code sign-up, login, and a profile with display name, email, notification opt-out, board colour, favourite Leaf and password change.

## Run locally
Requires Node 22.13+ (uses the built-in `node:sqlite`; nothing to compile).

```bash
npm install
npm start           # http://localhost:3000
```

The **first account created becomes the commissioner**, who creates, starts and deletes drafts and imports history.

### Settings (`.env` file)
Settings are environment variables. The easiest way to set them on your computer: copy **`.env.example`** to **`.env`** in the project folder and fill it in — `npm start` reads it automatically. `.env` holds passwords, so it is ignored by git and must never be committed or shared. On a host such as Fly.io, use `fly secrets set NAME=value` instead.

| Env var | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `INVITE_CODE` | `goleafsgo` | Code needed to sign up. **Change it** (see below). |
| `DB_FILE` | `data/draftboard.db` | SQLite database file |
| `APP_URL` | the address logged-in partners visit (e.g. https://ticketdraft.ca), else `http://localhost:PORT` | Public URL used for links in emails — **set it** (`https://ticketdraft.ca` on Railway). If missing, the Partners → Email notifications panel shows a warning |
| `RESEND_API_KEY` | *(unset)* | **Resend** API key — the way to send email on Railway (used first if set) |
| `MAIL_FROM` | Resend: `Leafs Ticket Draft <notifications@ticketdraft.ca>`; SMTP: `Leafs Ticket Draft <SMTP_USER>` | Sender name/address shown in emails (with Resend it must be on your verified domain) |
| `MAIL_REPLY_TO` | *(unset)* | Where replies go, e.g. `TicketTracker.Notification@gmail.com` |
| `SMTP_USER` | *(unset)* | SMTP (e.g. Gmail) account, for running on your own computer — e.g. `TicketTracker.Notification@gmail.com` |
| `SMTP_PASS` | *(unset)* | That account's **Gmail App Password** (16 letters; spaces are ignored) — *not* its normal password |
| `SMTP_HOST` / `SMTP_PORT` | `smtp.gmail.com` / `465` | Only needed for a non-Gmail provider |
| `SMTP_URL` | *(unset)* | Alternative to the above: one URL, e.g. `smtps://user%40gmail.com:APP_PASSWORD@smtp.gmail.com` |

With no email settings, emails are only written to the server log. If both Resend and SMTP are set, Resend is used.

### Email notifications with Resend (use this on Railway)
Railway blocks SMTP (Gmail) on its Free, Trial and Hobby plans, so the live site sends through **Resend**, an email service used over HTTPS. Emails come from **`notifications@ticketdraft.ca`**; replies go to **TicketTracker.Notification@gmail.com**. The free plan (100 emails/day, 3,000/month) is far more than the draft needs.
1. Sign up at **resend.com** (free) — using the TicketTracker.Notification@gmail.com address keeps everything in one place.
2. **Domains → Add domain → `ticketdraft.ca`.** Resend lists a few DNS records (TXT/MX, for SPF and DKIM). Add them exactly as shown wherever ticketdraft.ca's DNS is managed (your domain registrar, or Cloudflare). Wait until Resend shows the domain as **Verified** — minutes to a few hours.
3. **API Keys → Create API key** with *Sending access* (it starts with `re_`). Copy it — Resend shows it only once.
4. In Railway → app service → **Variables** (Raw Editor), add:
   ```
   RESEND_API_KEY=re_...your key...
   MAIL_FROM=Leafs Ticket Draft <notifications@ticketdraft.ca>
   MAIL_REPLY_TO=TicketTracker.Notification@gmail.com
   ```
   Seal `RESEND_API_KEY` if Railway offers it, then redeploy.
5. On ticketdraft.ca: **Partners → Email notifications** should say "Sending via **Resend**". Click **Send test email to me** — it shows ✅ or Resend's exact error (e.g. "domain is not verified").

**Still says "Not set up"?** The panel lists which settings the server can see (✓/✗, names only) and flags look-alike names it ignores. If `RESEND_API_KEY` shows ✗: (1) after saving variables, click **Deploy** on the banner Railway shows — staged changes don't reach the running app until deployed; (2) check the variable is on the **app service** (not the volume) and in the same **environment** (e.g. production) as ticketdraft.ca; shared/project variables must also be added to the service; (3) the name must be exactly `RESEND_API_KEY` — no spaces or lowercase.

If the key is ever exposed, delete it in Resend and create a new one. The `notifications@` address doesn't need a real mailbox — it only sends; replies go to the Gmail address.

### Email notifications with Gmail (SMTP) — on your own computer
1. Sign in to the Gmail account (`TicketTracker.Notification@gmail.com`) → **Google Account → Security** → turn on **2-Step Verification**.
2. Still under Security, open **App passwords** (or search "App passwords" in the account settings), create one named e.g. "Leafs Ticket Draft", and copy the 16-letter password. Google shows it only once.
3. Put it in the settings — never in the code or a chat:
   - **On your computer:** in `.env` set `SMTP_USER=TicketTracker.Notification@gmail.com` and `SMTP_PASS=<the app password>`, then restart (`npm start`).
   - **On Fly.io:** `fly secrets set SMTP_USER=TicketTracker.Notification@gmail.com SMTP_PASS="<the app password>" APP_URL=https://<app>.fly.dev`
4. Set `APP_URL` to the address partners use, so links in emails work.
5. In the app, go to **Partners → Email notifications → Send test email to me**. It shows ✅ or the exact error (e.g. a wrong app password). Check the spam folder the first time and mark it "Not spam".

If the app password is ever exposed, revoke it in the same App passwords screen and create a new one.

### Changing the invite code
The invite code is a server setting — it is not shown or editable inside the app (so it can't leak from a partner's screen). It is only needed when someone **signs up**; changing it never affects existing accounts.
- **Running on your computer:** set `INVITE_CODE=MyNewCode` in your `.env` file and restart (or one-off: `INVITE_CODE=MyNewCode npm start`; Windows PowerShell: `$env:INVITE_CODE="MyNewCode"; npm start`).
- **Hosted on Fly.io:** `fly secrets set INVITE_CODE=MyNewCode` — Fly restarts the app with the new code.
- **Other hosts:** set the `INVITE_CODE` environment variable in the host's settings and restart.

Tip: once all partners have signed up, set it to something long and random so no one else can create an account.

## Draft preferences & suggested picks
Each partner can set **private** draft preferences on their Profile page: preferred or avoided days of the week, up to 5 favourite opponents (ranked), whether to prioritize premium (most expensive) games, repeat opponents (happy to see a team again vs prefer variety), preseason games, start time, evening games out across the months of the season, a minimum number of days between games, and dates or date ranges to avoid (e.g. a trip).

On the draft board, a partner with preferences sees **💡 their suggested next pick**, with the reasons, two alternatives and a Select button. It is calculated on the server for the requesting partner only — nobody else (commissioner included) can see another partner's preferences or suggestions. With no preferences set, no suggestion is shown. Scoring lives in `src/suggest.js`.

## Commissioner tools
- **Partners** page: activate or deactivate partners (inactive partners can't log in and aren't offered for new drafts), make or remove commissioners, create a password-reset link to send by text, or delete a profile. Deleting someone with draft history keeps their name on past results and removes everything else.
- **New draft:** pick which partners take part (any number, 2+). The order pre-fills by rotating last season's order (the final pick moves to first), with last season's order shown for reference. Playoff drafts draw a random order.
- **On the board (⚙):** pause or resume, restart the current pick's clock, undo the last pick, restart the draft from pick 1, or reset it to setup to change partners and order.
- **Forgot password:** emailed reset link (2 hours, single use). Until email is configured, use the commissioner's reset link.
- **Team logos** load from the NHL's public logo server. Set `LOGO_URL` to another address pattern (`{abbr}`, `{variant}`), or to an empty value to turn logos off.

## Schedules
`schedules/*.csv` appear as "official" sources when you create a draft. `TML_2026-2027.csv` (42 home games) is included. Any CSV with a header row containing **Date** and **Team** (or Opponent) works. **Time**, **Type** (`Pre-Season` / `Regular Season` / `Playoffs`), **Price** and **Notes** are optional, and extra columns are ignored. Dates can be `29-Sep-26`, `2026-09-29` or `9/29/2026`. Games can also be added or removed by hand before a draft is created, and the commissioner can add games to an unfinished draft (**+ Game** on the board).

## Importing past drafts
**Ticket Tracker history (bundled).** `history/` holds every season from the partners' Ticket Tracker workbook (2002-03 to 2026-27), converted by `tools/convert_ticket_tracker.py`. To load it, go to **Import past drafts**, match each spreadsheet name (Q, Abela, Pope) to an account, and import. Each season keeps who got which game, the round-1 order, prices where recorded, the freebie, and games nobody drafted. The exact pick sequence exists only where the sheet recorded it (2026-27, 2021-22, 2019-20, 2002-03); 2026-27 also has pick times derived from its timestamps. To regenerate after editing the workbook:

```bash
pip install openpyxl
python3 tools/convert_ticket_tracker.py TicketTracker.xlsx history
```

**Any other CSV.** The single-draft import takes one row per pick:
```
Pick,Partner,Date,Team,Time,Price,Seconds
1,Mark,7-Oct-25,Montreal Canadiens,7:00 PM,$404,
2,Dave,11-Oct-25,Ottawa Senators,7:00 PM,$304,1:42
```
`Partner` must match an account's username or display name. Round 1's order comes from each partner's first pick. Imported drafts can be deleted and re-imported.

## Hosting
Partners in different places need the app on the internet. It's a single Node process with a SQLite file, so any host with a **persistent disk** works.

### Railway (current host — https://ticketdraft.ca)
Railway builds the app from the included `Dockerfile` automatically. Railway has no `.env` file: settings go in the service's **Variables** (the *Raw Editor* accepts the same `NAME=value` lines as `.env`).
1. **Volume (required):** the database lives on a Railway volume (ours: `leafs-ticket-draft-volume`). Its **mount path** must match the database location: the Dockerfile uses `/data/draftboard.db`, so mount it at **`/data`** — or, if it's mounted elsewhere, set `DB_FILE=<mount path>/draftboard.db`. Without this, every redeploy starts with an empty database.
2. **Backups:** turn on scheduled backups for that volume (the volume's *Backups* settings) — daily is plenty.
3. **Variables** (app service → *Variables* → *Raw Editor*):
   ```
   APP_URL=https://ticketdraft.ca
   INVITE_CODE=<your invite code>
   RESEND_API_KEY=<resend api key>
   MAIL_FROM=Leafs Ticket Draft <notifications@ticketdraft.ca>
   MAIL_REPLY_TO=TicketTracker.Notification@gmail.com
   ```
   Leave `PORT` unset (Railway sets it). Seal `RESEND_API_KEY` if Railway offers it. Save, then redeploy. (Set up Resend first — see "Email notifications with Resend".)
4. **Check email:** on the live site, **Partners → Email notifications → Send test email to me**.
   Why Resend and not Gmail: **Railway blocks outbound SMTP on the Free, Trial and Hobby plans** (Pro and above only), and recommends HTTPS email services on every plan — see [Railway: Outbound Networking](https://docs.railway.com/networking/outbound-networking).
5. **Domain:** ticketdraft.ca is registered at **Cloudflare**, which also runs its DNS: one record points the domain at Railway (attached as a custom domain; HTTPS is automatic) and Resend's verification records live alongside it. See `docs/ARCHITECTURE.md` §0 for the full picture.
6. Deploys happen when the connected GitHub branch changes; make sure Railway is watching the branch you merge into.

### Fly.io (alternative, ~US$2–5/month)
Toronto region, HTTPS included.
```bash
fly launch --copy-config --no-deploy        # pick a unique app name
fly volumes create draftboard_data --region yyz --size 1
fly secrets set INVITE_CODE=... APP_URL=https://<app>.fly.dev SMTP_USER=TicketTracker.Notification@gmail.com SMTP_PASS="<gmail app password>"
fly deploy
```
Other options: Render (paid plan with a disk) or any small VPS using the `Dockerfile`. Back up the SQLite file occasionally (`fly ssh sftp get /data/draftboard.db`).

## Tests
```bash
npm test
```
Runs the automated suite (`test/`) with Node's built-in test runner — nothing extra to install. It starts a real server on a spare port with a throwaway database and a fake mail server, then checks the main rules end to end: sign-up and the invite code, sign-in protection, commissioners, snake order, picks, pause/time outs, undo, private suggestions, trades, playoff rounds and single seats, automatic reminders, and the 24-season history import (totals must match the Ticket Tracker). It takes under a minute. Run it before deploying a change; add or update tests whenever behaviour changes.

## Security notes
- Passwords are stored hashed (scrypt); logins use an HttpOnly cookie (Secure on HTTPS).
- **Sign-in protection:** after 8 wrong passwords for one username from one place (or 30 from one place for any username) in 15 minutes, logins are paused with "Too many attempts — please wait N minutes". Also limited: wrong invite codes (10/hour), password-reset requests (5/hour), bad reset links (10 per 15 minutes). Limits are counted per server process and reset when it restarts.
- Secrets (email app password, invite code) live only in `.env` or host variables — never in the code.

## Layout
- `server.js`: Express API, auth (scrypt + session cookies), draft/trade logic, imports, Server-Sent Events.
- `src/db.js`: SQLite schema. `src/schedule.js`: CSV parsing. `src/mail.js`: email. `src/teams.js`: NHL teams.
- `public/`: single-page front end (vanilla JS, no build step).
