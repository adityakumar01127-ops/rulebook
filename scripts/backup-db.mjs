import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import ws from "ws";

function loadEnv(filePath) {
  try {
    const raw = readFileSync(filePath, "utf8");
    for (const line of raw.split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
      }
    }
  } catch {
    // Ignore missing file
  }
}

loadEnv(join(process.cwd(), ".env.local"));

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();

if (!url || !secretKey) {
  console.error(
    "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY in environment / .env.local"
  );
  process.exit(1);
}

const admin = createClient(url, secretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  realtime: { transport: ws },
});

const TABLES = [
  "rules",
  "rule_versions",
  "checkins",
  "owed_rules",
  "user_rewards",
  "chat_messages",
  "reminder_settings",
  "push_subscriptions",
  "reminder_deliveries",
  "reminder_rule_logs",
];

async function run() {
  const snapshot = {
    backed_up_at: new Date().toISOString(),
    supabase_url: url,
    tables: {},
  };

  for (const table of TABLES) {
    const { data, error } = await admin.from(table).select("*");
    if (error) {
      // Optional v2 tables might not exist yet when backing up v1
      snapshot.tables[table] = { skipped: true, reason: error.message };
    } else {
      snapshot.tables[table] = { count: data.length, rows: data };
    }
  }

  const outDir = join(process.cwd(), "backups");
  mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outPath = join(outDir, `rulebook-backup-${stamp}.json`);
  writeFileSync(outPath, JSON.stringify(snapshot, null, 2));
  console.log(`Backup written to ${outPath}`);
  for (const [table, info] of Object.entries(snapshot.tables)) {
    console.log(
      `  - ${table}: ${info.skipped ? `skipped (${info.reason})` : `${info.count} rows`}`
    );
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
