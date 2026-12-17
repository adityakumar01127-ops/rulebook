# Rule Book

A mobile-first personal digital notebook for honest daily rules, built with Next.js (App Router, TypeScript, Tailwind CSS), Supabase (Auth + Postgres with Row Level Security), and Google Gemini (**Curl**).

## Core Rules

1. Write a rule you can complete.
2. If you can't do it, add one more rule of similar difficulty. The old rule stays.
3. Be honest with yourself.

---

## Features

- **Ruled-paper notebook UI**: Warm paper surface, blue horizontal rules, red vertical margin line, ink-blue typography, handwritten headings (`Caveat`), readable sans-serif body (`Plus Jakarta Sans`), large tap targets (`44px–52px`), and persisted light/dark mode.
- **Email Authentication**: Sign up and log in with email and password via Supabase Auth.
- **Trusted Server-Only Writes & Strict RLS**: Browser clients have `SELECT`-only database permissions; all check-in, skip verdict, owed-rule, reward token, and rule lifecycle mutations run through verified Next.js server routes using `SUPABASE_SECRET_KEY`.
- **Daily Check-In + "Skip with reason"**:
  - Mark each active rule `"I did it"`, `"I couldn't"`, or `"Skip"` with a short reason (no proof or private details required).
  - Curl approves unavoidable situations (illness, emergencies, family crises), detects danger/distress immediately with country-appropriate crisis help lines + international fallback, and kindly questions avoidable reasons (allowing you to add detail, accept the miss, or override with a written `"I am being honest"` note).
  - If Curl is unavailable, skips are saved as `"pending_skip"` with no penalty and automatically re-evaluated when Curl is back (48-hour decision window once a declined verdict is seen; 7-day past appeal window).
- **Gentle Rewards** (`/rewards`):
  - **1 relief token** per **7 kept check-ins** (maximum `3`), redeemable to clear an open owed rule (and refunded if the miss is later corrected to done or appealed).
  - **Kept** stamp animation + brief Curl praise, **Comeback** stamp (keeping a rule after a miss), and **Honesty** stamp (logging a miss).
  - Permanent unlocks at **10** (pen colors), **30** (paper styles), and **100** (stickers) kept check-ins—never taken away and never double-counted on same-day edits.
- **Rule Lifecycle (Pause / Edit / Retire / Restore)**:
  - Normal edits, pauses, and retirements (short reason required, no Curl approval needed) take effect starting the **next local day** while today's check-in, historical wording (`rule_versions`), and existing owed-rule difficulties remain intact.
  - Rules marked harmful to health or safety stop **immediately today** and mark their open owed rules `'dismissed'` (never hard-deleted).
  - Retired rules can be restored (with an explicit safety confirmation if stopped for safety).
- **Original vs. Penalty Rules**:
  - **Original rules** are your ongoing core rules (`original`). Missing one creates an open owed rule of the same difficulty.
  - Adding a rule to fulfill an owed rule creates a **Penalty rule** (`penalty`, visually distinct), which completes after **5 kept days** (non-consecutive) and shows `X/5` progress.
  - Missing or skipping a penalty rule never creates another owed rule.
  - After **7 days** (`penalty_review_due_date`), an incomplete penalty rule asks you to **continue for 7 more days** or **shrink it** (gentler wording and/or lower difficulty)—it never expires just from being ignored.
- **Completed penalty rules** leave **Today** and remain in **History** (and `All Rules → Done`). Penalty rules cannot be retired to escape them, except for health or safety.
- **Optional Web Push Reminders** (`/reminders`):
  - **Off by default**; configure local times per active rule, quiet hours, and lock-screen privacy (`rule text hidden by default`).
  - **Gentle** (default) and **Challenge me** (opt-in) copy under 60 characters, rotated without repeating on consecutive days, automatically switching to **Gentle** after skips or for food, exercise, sleep, or health rules.
  - Scheduled via **Supabase Cron** (`pg_cron` + `pg_net`) calling `/api/reminders/dispatch`, with at most `1` reminder per rule and `3` notifications per day (grouping rules when needed), PWA manifest, and Service Worker tap spotlight (`Start now` + `I did it`).
- **History Calendar** (`/history`): Shows **Kept**, **Skipped**, **Mixed**, **Missed**, and **Blank** days, Original vs. Penalty badges, historical wording, honest overrides, dismissed owed-rule reasons, 7-day past miss appeals, and **Repeated Skip Reasons** reflection.

---

## Setup Instructions

### 1. Install dependencies

```bash
npm install
```

### 2. Environment Variables (`.env.local`)

`.env.local` is gitignored so secrets are never committed. Fill in:

```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_key_here
SUPABASE_SECRET_KEY=sb_secret_your_secret_key_here

GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-4-hydrogen

NEXT_PUBLIC_VAPID_PUBLIC_KEY=your_vapid_public_key
VAPID_PRIVATE_KEY=your_vapid_private_key
VAPID_SUBJECT=mailto:support@rulebook.local
CRON_SECRET=your_random_cron_secret
```

> Generate VAPID keys with `npx web-push generate-vapid-keys`. Note: use Supabase's **Publishable** (`sb_publishable_...`) and **Secret** (`sb_secret_...`) keys from **Project Settings → API Keys** rather than legacy `anon`/`service_role` keys.

### 3. Database Setup, Backup & Copy-First Migration

- **Fresh project**: Run [`supabase/schema.sql`](supabase/schema.sql) in your Supabase **SQL Editor**.
- **Upgrading an existing v1/v2 project**:
  1. Back up your live database first:
     ```bash
     npm run backup:db
     ```
     This exports a timestamped JSON snapshot into the gitignored `backups/` folder.
  2. Test [`supabase/migration_v4.sql`](supabase/migration_v4.sql) (or `migration_v2.sql` → `migration_v3.sql` → `migration_v4.sql` if upgrading older versions) on a **copy/staging Supabase project** (or Supabase Branch) first, and run the DB/RLS integration tests against it (configured via `.env.test.local` with `TEST_SUPABASE_URL`, `TEST_SUPABASE_PUBLISHABLE_KEY`, `TEST_SUPABASE_SECRET_KEY`):
     ```bash
     npm run test:db
     ```
  3. Once verified on the copy, run [`supabase/migration_v4.sql`](supabase/migration_v4.sql) in your primary project's SQL Editor.
  4. To enable scheduled **Supabase Cron** push dispatch against a deployed HTTPS URL, add two Supabase Vault secrets in your project dashboard (`rulebook_dispatch_url` = `https://your-app-domain/api/reminders/dispatch` and `rulebook_cron_secret` = the same value as `CRON_SECRET`).

### 4. Run Locally

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## Deploy to Vercel

1. **Import repo**: In [Vercel](https://vercel.com/new), import `adityakumar01127-ops/rulebook` (Framework Preset: **Next.js**, Node.js `22.x`).
2. **Add Environment Variables** (Production & Preview) in **Project Settings → Environment Variables** matching `.env.local`:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SECRET_KEY`
   - `GEMINI_API_KEY`
   - `GEMINI_MODEL` (`gemini-4-hydrogen`)
   - `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
   - `VAPID_PRIVATE_KEY`
   - `VAPID_SUBJECT` (use `mailto:your-email@example.com` or `https://your-app.vercel.app` — avoid `.local` in production for Apple Web Push compatibility)
   - `CRON_SECRET`
3. **Configure Supabase Auth URLs**: In Supabase **Authentication → URL Configuration**, set **Site URL** to `https://your-app.vercel.app` and add `https://your-app.vercel.app/**` to **Redirect URLs**.
4. **Verify deployment health**: Open `https://your-app.vercel.app/api/health` and confirm all checks report `true`.
5. **Connect Supabase Cron (`pg_cron` + `pg_net`) to Vercel** (for Web Push reminders): Run once in the Supabase **SQL Editor** with your deployed URL and `CRON_SECRET`:
   ```sql
   select vault.create_secret('https://your-app.vercel.app/api/reminders/dispatch', 'rulebook_dispatch_url');
   select vault.create_secret('<YOUR_CRON_SECRET>', 'rulebook_cron_secret');
   ```

---

## Scripts

- `npm run dev` — Start the Next.js development server.
- `npm run build` — Build for production.
- `npm run lint` — Run ESLint.
- `npm run backup:db` — Export a JSON backup snapshot to `backups/`.
- `npm run test:helpers` — Run unit tests for date, rewards, crisis resources, and rule-version helpers.
- `npm run test:db` — Run live Postgres RPC, direct-write denial, and RLS isolation tests.
