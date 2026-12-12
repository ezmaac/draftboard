# Leafs Ticket Draft — Architecture Overview

*A plain-language summary of how the app is built, how its data is managed, and how the live site at **ticketdraft.ca** is put together. Last updated: 2026-12-12.*

> Keep this document current: any change to the app's components, data storage, dependencies, hosting or live-update approach must be reflected here (see `CLAUDE.md`). For full technical detail see §10 of [`REQUIREMENTS.md`](REQUIREMENTS.md).

## In one sentence
A **full-stack** web app — browser front end, server back end and database — deliberately kept small: **one Node.js program and one database file**, with only two outside libraries.

```
  Browser (phone / computer)                Server (one Node.js process)                 Storage
 ┌──────────────────────────┐   HTTPS   ┌───────────────────────────────────┐   ┌────────────────────────┐
 │ Single-page app          │──JSON────▶│ Express web server                │──▶│ SQLite file            │
 │ index.html, app.js,      │◀──────────│  • 47 API routes                  │   │ data/draftboard.db     │
 │ app.css (no framework)   │           │  • draft engine, clock, trades    │   └────────────────────────┘
 │                          │◀──live────│  • live-update hub (SSE)          │   ┌────────────────────────┐
 │ EventSource (live feed)  │  updates  │  • suggestion scoring             │──▶│ Bundled files:         │
 └──────────────────────────┘           │  • time-out timers                │   │ schedules/*.csv        │
          │                             │  • email sender (Resend/SMTP) ────┼──▶│ history/*.csv          │
          └─▶ NHL logo images, Google Fonts (loaded directly by the browser)│   └────────────────────────┘
                                        └───────────────────────────────────┘
```

## 0. The live site — how it is put together
The app at **https://ticketdraft.ca** is built from a handful of outside services, each doing one job:

```
                 ┌──────────────────────────── Cloudflare ─────────────────────────────┐
  Partners ─────▶│ ticketdraft.ca: domain registration + DNS                            │
  (phone/PC)     │  • web record → points the domain at Railway                         │
                 │  • Resend records (SPF/DKIM) → prove emails from ticketdraft.ca real  │
                 └───────────────┬──────────────────────────────────────────────────────┘
                                 │ HTTPS
                                 ▼
  GitHub ──deploys──▶ ┌─────────────── Railway ───────────────┐        ┌──── Resend ────┐
  ezmaac/draftboard   │ App service: the Node.js app,          │─HTTPS─▶│ sends email as  │──▶ partners'
  (the code)          │ built from the Dockerfile               │  API   │ notifications@ │    inboxes
                      │ Variables: settings + secrets          │        │ ticketdraft.ca │
                      │ Volume: leafs-ticket-draft-volume      │        └───────┬────────┘
                      │  (/data/draftboard.db — the database)  │                │ replies
                      │  + scheduled backups                   │                ▼
                      └────────────────────────────────────────┘     TicketTracker.Notification
                                                                       @gmail.com (inbox)
  The browser also loads team logos (NHL's public logo server) and fonts (Google Fonts) directly.
```

| Service | Role | What's set up there |
|---|---|---|
| **GitHub** — `ezmaac/draftboard` | Holds the code and all project documents | Railway deploys automatically when the connected branch changes |
| **Railway** (railway.com) — Free plan now, Hobby planned | Hosting: runs the app 24/7 with HTTPS | **App service** built from the `Dockerfile`; **Variables** hold the settings and secrets (invite code, `APP_URL=https://ticketdraft.ca`, `RESEND_API_KEY`, `MAIL_FROM`, `MAIL_REPLY_TO`); custom domain **ticketdraft.ca** attached |
| **Railway volume** — `leafs-ticket-draft-volume` | Permanent storage for the database | Mounted at `/data` (the app's database file is `/data/draftboard.db`); scheduled backups. Without it, every redeploy would start with an empty database |
| **Cloudflare** | Domain registration and DNS for **ticketdraft.ca** | A record pointing ticketdraft.ca at Railway (as Railway instructs for custom domains), plus Resend's verification records (SPF/DKIM — TXT/MX) |
| **Resend** (resend.com) — free plan | Sends all app emails over HTTPS | Domain **ticketdraft.ca** verified; an API key with sending access (stored only in Railway Variables). Free plan: 100 emails/day, 3,000/month — far more than needed |
| **Gmail** — TicketTracker.Notification@gmail.com | Inbox for replies | Set as the reply-to address on every email. (Its SMTP sending is only used when running the app on a personal computer — Railway blocks SMTP below its Pro plan) |
| **NHL logo server, Google Fonts** | Team logos and typefaces | Nothing to set up; loaded by each partner's browser |

**How a change reaches the live site**
1. Code and documents are updated in GitHub (and `npm test` passes).
2. Railway notices the change on the branch it watches, rebuilds from the `Dockerfile` and restarts the app. The database on the volume is untouched.
3. New columns are added automatically at start-up, so existing drafts and history carry over.

**Where settings and secrets live**
- **Live site:** Railway → app service → **Variables**. Railway has no `.env` file; its Raw Editor takes the same `NAME=value` lines. Variable changes only take effect after Railway **deploys** them.
- **Personal computer:** a private `.env` file (git-ignored; template `.env.example`).
- Secrets (the Resend API key, any Gmail app password) never go in the code, documents or chat. The **Partners → Email notifications** panel shows which settings the server can see — names only, never values.

**Running costs (approximate)**
| Item | Cost |
|---|---|
| Railway | Free plan now; Hobby (~US$5/month) planned. Pro (~US$20/month) isn't needed — email goes through Resend, not SMTP |
| Cloudflare domain | Yearly renewal of ticketdraft.ca, at Cloudflare's at-cost registrar price |
| Resend | Free plan |
| GitHub, Gmail, NHL logos, Google Fonts | Free |

**If something breaks — where to look**
| Symptom | Likely place |
|---|---|
| ticketdraft.ca doesn't load | Railway (is the service running? did the last deploy fail?) then Cloudflare DNS |
| Data disappeared after a deploy | Railway volume: is it attached and mounted at `/data` (or does `DB_FILE` match)? Restore from a volume backup |
| Emails stopped / test email fails | Partners → Email notifications (shows Resend's exact error), then Resend dashboard (domain still verified? key still valid? daily limit?) |
| Links in emails go to the wrong address (e.g. localhost) | `APP_URL` variable on Railway must be `https://ticketdraft.ca` (then Deploy). If it's missing, the app falls back to the address partners visit and the Email notifications panel shows a warning |
| A setting change didn't take effect | Railway shows a pending change — click **Deploy** |

## 1. Front end — runs in the browser
- **A single page that redraws itself** for each screen. Screens are addresses after `#` (e.g. `#/board/5`, `#/history`).
- **No framework, no build step:** three plain files in `public/` — `index.html`, `app.css`, `app.js` — served as-is.
- **Talks to the server with JSON requests** ("get draft 5", "make pick: game 12").
- **Live updates:** keeps an open Server-Sent Events connection. When anything changes (a pick, pause, time out, someone joining), the server sends a short "changed" message and every open screen re-fetches the latest state — so all partners see picks instantly. The same connection reports who is in the draft room.
- **Stores almost nothing locally** — only your board filter choices. Everything else lives on the server.
- **The clock** is drawn by the browser from timestamps the server provides, so it ticks smoothly without asking the server every second.
- **Phone layout** is handled in the same files (a phone-only section of `app.css`).

## 2. Back end — the server
- **Node.js 22 + Express 5**: serves the front-end files and the JSON API (47 routes).
- **Rules are enforced here**, not just in the browser:
  - **Accounts and security:** invite-code sign-up; passwords stored hashed (scrypt), never in plain text; 30-day login via a secure, HttpOnly session cookie; single-use password-reset links; **sign-in protection** that pauses logins after repeated wrong passwords and limits invite-code guesses and reset requests (`src/ratelimit.js`, kept in memory).
  - **Permissions:** partner vs commissioner (several commissioners allowed, at least one always kept).
  - **Draft engine:** whose turn it is (snake/linear), playoff seat rules, order rotation, server-side random draws, blocking picks during a time out.
  - **Clock:** the server stores *when* a pick went on the clock and how long it has been paused, rather than counting itself — so it stays accurate across restarts.
  - **Excel export:** builds `.xlsx` workbooks of completed drafts on request (`src/xlsx.js` — written in-house, so no extra library; it zips the spreadsheet XML with Node's built-in compression).
  - **Trades, history imports and suggestion scoring** (`src/suggest.js`) — suggestions are only ever calculated for the person asking.
- **Timers** end time outs on schedule even if nobody has the board open (re-armed if the server restarts), and a once-a-minute job sends **automatic reminder emails** to whoever has been on the clock too long (`src/reminders.js`).
- **Email**: on the live site via **Resend**, an email service called over HTTPS (Railway blocks SMTP on its Free/Hobby plans), sent from **notifications@ticketdraft.ca** with replies going to **TicketTracker.Notification@gmail.com**. Gmail over SMTP (nodemailer) also works when running on your own computer. Unconfigured, messages go to the server log. Commissioners can check the setup with a test email on the Partners page.

**Server files:** `server.js` (routes and logic) · `src/db.js` (database setup) · `src/teams.js` (teams, colours) · `src/schedule.js` (CSV reading) · `src/suggest.js` (preferences and scoring) · `src/mail.js` (email) · `src/ratelimit.js` (sign-in protection) · `src/reminders.js` (reminder timing) · `src/xlsx.js` (Excel export) · `test/` (automated tests).

## 3. Data — how it is managed
- **Database: SQLite**, built into Node 22 — no separate database server to install or run. The whole database is **one file**, `data/draftboard.db`. Backing up = copying that file.

| Table | Holds |
|---|---|
| `users` | Accounts, commissioner role, active/removed status, colour, private draft preferences |
| `sessions`, `password_resets` | Logins and single-use reset links |
| `drafts` | Each draft's settings and status, clock timestamps, current time out |
| `draft_order` | Who picks in which position |
| `games` | Games in each draft: date, opponent, price (for the pair), playoff round/game, single-seat flag |
| `picks` | Every pick: who drafted it, **who owns it now** (trades change this), seat, time taken |
| `trades`, `trade_items` | Trade requests and the games involved |

- **The server is the single source of truth.** Browsers never change data directly; they ask the server, which checks the rules and saves.
- **Transactions** wrap picks, trades and imports, so two people clicking at the same moment can't both take the same game.
- **Automatic upgrades:** new columns are added when the server starts, so updates don't wipe existing data.
- **Reference data ships with the app as files:** the official 2026-27 schedule (`schedules/`), 24 seasons of converted history (`history/`), and the team list and colours (in code).
- **One separate, offline tool:** a Python script (`tools/convert_ticket_tracker.py`) converted the partners' Excel workbook into the history files. It is run by hand when needed and is not part of the running app.

## 4. What it needs to run
| Need | Detail |
|---|---|
| Software | **Node.js 22.13+** only. `npm install` adds just two libraries: **express** and **nodemailer**. |
| Hosting | One small server with a **persistent disk** (so the database file survives restarts) and **HTTPS**. **Currently Railway** (app service + volume `leafs-ticket-draft-volume` at `/data`, with backups), domain **ticketdraft.ca** via **Cloudflare**, email via **Resend** — see §0. A Fly.io config is also included as an alternative. |
| Settings | Environment variables, kept in a private, git-ignored **`.env`** file on your computer (template `.env.example`; `npm start` loads it) or as host secrets on Fly.io: invite code, email (`RESEND_API_KEY`, `MAIL_FROM`, `MAIL_REPLY_TO` on Railway; or Gmail `SMTP_USER` + `SMTP_PASS` locally), site address (`APP_URL`), logo source, port, database location. Passwords never go in the code. |
| External services | GitHub (code), Railway (hosting), Cloudflare (domain + DNS), Resend (email), Gmail (reply inbox; SMTP for local use), NHL logo server and Google Fonts — see §0. |

## 5. Why it's built this way
- **Good fit for a handful of partners:** cheap to host, nothing to administer, one file to back up, very few dependencies to keep up to date.
- **The trade-off:** it is designed to run as **one server instance** — the SQLite file and the live-update connections both live inside that one process. That is fine for a few (or even dozens of) users. Serving thousands across several servers would mean swapping in a database server (e.g. PostgreSQL) and a shared messaging service for live updates — not needed here.

## 6. Automated tests
`npm test` runs the project's test suite (`test/`) using Node's built-in test runner — no extra software. It starts a real copy of the server with a throwaway database and a fake mail server and checks the main rules end to end (sign-in, drafting, time outs, trades, playoffs, reminders, history totals). Run it before every deploy.

## 7. Example: what happens when you make a pick
1. You tap a tile and **Lock it in** → the browser sends "pick game 12 in draft 5".
2. The server checks you're logged in, it's your turn (or you're a commissioner), there's no time out, and the game is still open.
3. In one transaction it saves the pick (with time taken, excluding paused/time-out time) and restarts the clock for the next partner.
4. It sends emails if this is an email draft, then broadcasts "draft 5 changed" over the live connection.
5. Every open board re-fetches the draft and redraws — the game turns grey with your name, and the next partner hears the "you're on the clock" beep.
