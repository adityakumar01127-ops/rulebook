import { NextResponse, type NextRequest } from "next/server";
import { GoogleGenAI, type Interactions } from "@google/genai";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getGeminiServerConfig,
  isSupabaseConfigured,
  isSupabaseSecretConfigured,
} from "@/lib/env";
import { getTodayInTimeZone, isValidTimeZone } from "@/lib/date";
import type { ChatMessage, Checkin, OwedRule, Rule } from "@/types/database";

const MAX_MESSAGE_LENGTH = 500;
const RECENT_HISTORY_LIMIT = 12;
const RATE_LIMIT_PER_MINUTE = 6;
const RATE_LIMIT_PER_HOUR = 30;

// In-memory burst protection (per server instance) paired with DB-backed rate check.
const memoryBurstLog = new Map<string, number[]>();

function checkMemoryBurst(userId: string, nowMs: number): number | null {
  const oneMinuteAgo = nowMs - 60_000;
  const timestamps = (memoryBurstLog.get(userId) ?? []).filter(
    (t) => t > oneMinuteAgo
  );
  if (timestamps.length >= RATE_LIMIT_PER_MINUTE) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((timestamps[0] + 60_000 - nowMs) / 1000)
    );
    memoryBurstLog.set(userId, timestamps);
    return retryAfterSec;
  }
  timestamps.push(nowMs);
  memoryBurstLog.set(userId, timestamps);
  return null;
}

function isQuotaOrRateError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as {
    status?: number;
    code?: number | string;
    message?: string;
  };
  if (anyErr.status === 429 || anyErr.code === 429) return true;
  const msg = String(anyErr.message ?? "").toLowerCase();
  return (
    msg.includes("quota") ||
    msg.includes("resource_exhausted") ||
    msg.includes("rate limit") ||
    msg.includes("too many requests") ||
    msg.includes("429")
  );
}

function buildSystemInstruction(params: {
  today: string;
  rules: Rule[];
  todayCheckins: Checkin[];
  openOwedRules: OwedRule[];
  keptCountsByRule: Map<string, number>;
}): string {
  const activeRules = params.rules.filter(
    (r) => (r.status ?? (r.is_active ? "active" : "paused")) === "active"
  );
  const pausedRules = params.rules.filter(
    (r) => (r.status ?? (r.is_active ? "active" : "paused")) === "paused"
  );
  const checkinMap = new Map(params.todayCheckins.map((c) => [c.rule_id, c]));

  const activeLines =
    activeRules.length === 0
      ? "None yet."
      : activeRules
          .map((r) => {
            const c = checkinMap.get(r.id);
            const status = c
              ? `${c.status}${c.note ? ` (note: "${c.note}")` : ""}`
              : "not checked in yet";
            const typeTag =
              r.rule_type === "penalty"
                ? `penalty ${params.keptCountsByRule.get(r.id) ?? 0}/${r.penalty_target_days ?? 5}`
                : "original";
            return `- "${r.title}" [${typeTag}, difficulty ${r.difficulty}/5, today: ${status}]`;
          })
          .join("\n");

  const pausedLines =
    pausedRules.length === 0
      ? "None."
      : pausedRules
          .map((r) => `- "${r.title}" [difficulty ${r.difficulty}/5]`)
          .join("\n");

  const owedLines =
    params.openOwedRules.length === 0
      ? "None."
      : params.openOwedRules
          .map((o) => `- Owed rule at difficulty ${o.difficulty}/5`)
          .join("\n");

  return [
    "You are Curl, a kind, brief helper inside the user's personal Rule Book notebook.",
    "Core Rule Book philosophy:",
    "1. Write a rule you can complete.",
    "2. If you can't do it, add one more rule of similar difficulty. The old rule stays.",
    "3. Be honest with yourself.",
    "",
    "Strict guidance for your replies:",
    "- Be warm, calm, and brief (2-4 short sentences or a tiny bullet list).",
    "- Help the user finish an existing rule with one concrete, doable next step, or compare difficulty (1-5 scale: 1=very light, 2=light, 3=steady, 4=challenging, 5=heavy).",
    "- NEVER suggest punishment, guilt, harsh self-talk, or doubling down with harder rules.",
    "- Watch for overload: if active or owed rules are piling up (e.g. 5+ active rules or 2+ open owed rules) OR if any rule/request could harm sleep, eating, nutrition, hydration, rest, or physical/mental health, gently point that out and suggest smaller, kinder rules—or pausing/dismissing unrealistic ones.",
    "- Penalty rules complete after 5 kept days (non-consecutive) and never create new owed rules if missed or skipped.",
    "",
    `User's local date today: ${params.today}`,
    `Active rules (${activeRules.length}):\n${activeLines}`,
    `Paused rules (${pausedRules.length}):\n${pausedLines}`,
    `Open owed rules (${params.openOwedRules.length}):\n${owedLines}`,
  ].join("\n");
}

export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not configured." },
      { status: 503 }
    );
  }

  let geminiConfig: { apiKey: string; model: string };
  try {
    geminiConfig = getGeminiServerConfig();
  } catch {
    return NextResponse.json(
      { error: "Curl is not configured yet. Add GEMINI_API_KEY to .env.local." },
      { status: 503 }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

  let body: { message?: unknown; timezone?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const message =
    typeof body.message === "string" ? body.message.trim() : "";
  if (!message) {
    return NextResponse.json(
      { error: "Please write a short message for Curl." },
      { status: 400 }
    );
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return NextResponse.json(
      {
        error: `Please keep your message under ${MAX_MESSAGE_LENGTH} characters (currently ${message.length}).`,
      },
      { status: 400 }
    );
  }

  const nowMs = Date.now();
  const retryAfter = checkMemoryBurst(user.id, nowMs);
  if (retryAfter !== null) {
    return NextResponse.json(
      {
        error: `You're sending messages a bit quickly. Please wait ${retryAfter}s before asking Curl again.`,
      },
      { status: 429, headers: { "Retry-After": String(retryAfter) } }
    );
  }

  const oneMinuteIso = new Date(nowMs - 60_000).toISOString();
  const oneHourIso = new Date(nowMs - 3_600_000).toISOString();

  const [minuteCountRes, hourCountRes] = await Promise.all([
    supabase
      .from("chat_messages")
      .select("id", { count: "exact", head: true })
      .eq("role", "user")
      .gte("created_at", oneMinuteIso),
    supabase
      .from("chat_messages")
      .select("id", { count: "exact", head: true })
      .eq("role", "user")
      .gte("created_at", oneHourIso),
  ]);

  if ((minuteCountRes.count ?? 0) >= RATE_LIMIT_PER_MINUTE) {
    return NextResponse.json(
      {
        error:
          "Please take a short pause — Curl allows up to 6 messages per minute.",
      },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  if ((hourCountRes.count ?? 0) >= RATE_LIMIT_PER_HOUR) {
    return NextResponse.json(
      {
        error:
          "You've reached Curl's hourly limit (30 messages/hour). Take a break and come back later.",
      },
      { status: 429, headers: { "Retry-After": "300" } }
    );
  }

  const metaTz =
    typeof user.user_metadata?.timezone === "string" &&
    isValidTimeZone(user.user_metadata.timezone)
      ? user.user_metadata.timezone
      : null;
  const reqTz =
    typeof body.timezone === "string" && isValidTimeZone(body.timezone)
      ? body.timezone
      : null;
  const timezone = metaTz || reqTz || "UTC";
  const today = getTodayInTimeZone(timezone);

  const [rulesRes, checkinsRes, doneCheckinsRes, owedRes, historyRes] =
    await Promise.all([
      supabase
        .from("rules")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(40),
      supabase.from("checkins").select("*").eq("checkin_date", today),
      supabase
        .from("checkins")
        .select("rule_id")
        .eq("status", "done"),
      supabase
        .from("owed_rules")
        .select("*")
        .eq("status", "open")
        .order("created_at", { ascending: true })
        .limit(20),
      supabase
        .from("chat_messages")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(RECENT_HISTORY_LIMIT),
    ]);

  const rules = (rulesRes.data ?? []) as Rule[];
  const todayCheckins = (checkinsRes.data ?? []) as Checkin[];
  const keptCountsByRule = new Map<string, number>();
  for (const row of doneCheckinsRes.data ?? []) {
    const rid = (row as { rule_id: string }).rule_id;
    keptCountsByRule.set(rid, (keptCountsByRule.get(rid) ?? 0) + 1);
  }
  const openOwedRules = (owedRes.data ?? []) as OwedRule[];
  const recentMessages = ((historyRes.data ?? []) as ChatMessage[]).sort((a, b) => {
    const tDiff =
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    if (tDiff !== 0) return tDiff;
    if (a.role === b.role) return 0;
    return a.role === "user" ? -1 : 1;
  });

  const steps: Interactions.Step[] = recentMessages.map((msg) =>
    msg.role === "user"
      ? { type: "user_input", content: [{ type: "text", text: msg.content }] }
      : { type: "model_output", content: [{ type: "text", text: msg.content }] }
  );
  steps.push({
    type: "user_input",
    content: [{ type: "text", text: message }],
  });

  const systemInstruction = buildSystemInstruction({
    today,
    rules,
    todayCheckins,
    openOwedRules,
    keptCountsByRule,
  });

  let replyText = "";
  try {
    const ai = new GoogleGenAI({ apiKey: geminiConfig.apiKey });
    const interaction = await ai.interactions.create({
      model: geminiConfig.model,
      system_instruction: systemInstruction,
      input: steps,
      store: false,
      generation_config: {
        thinking_level: "low",
        max_output_tokens: 1000,
      },
    });
    replyText = (interaction.output_text ?? "").trim();
  } catch (err) {
    if (isQuotaOrRateError(err)) {
      return NextResponse.json(
        {
          error:
            "Curl's free AI quota has been reached for now. Take a breath, keep your rules gentle, and try again in a little while.",
          quotaExceeded: true,
        },
        { status: 429 }
      );
    }
    return NextResponse.json(
      {
        error:
          "Curl couldn't reply right now. Please try again in a moment.",
      },
      { status: 502 }
    );
  }

  if (!replyText) {
    replyText =
      "Take one small, kind step today. If a rule feels too heavy, it's okay to make it smaller or pause it.";
  }

  const userCreatedAt = new Date(nowMs).toISOString();
  const assistantCreatedAt = new Date(nowMs + 1).toISOString();

  const admin = isSupabaseSecretConfigured() ? createAdminClient() : supabase;

  const { data: insertedRows, error: insertError } = await admin
    .from("chat_messages")
    .insert([
      { user_id: user.id, role: "user", content: message, created_at: userCreatedAt },
      {
        user_id: user.id,
        role: "assistant",
        content: replyText,
        created_at: assistantCreatedAt,
      },
    ])
    .select("*");

  if (insertError || !insertedRows || insertedRows.length < 2) {
    return NextResponse.json({
      userMessage: {
        id: `temp-u-${nowMs}`,
        user_id: user.id,
        role: "user",
        content: message,
        created_at: new Date(nowMs).toISOString(),
      },
      assistantMessage: {
        id: `temp-a-${nowMs}`,
        user_id: user.id,
        role: "assistant",
        content: replyText,
        created_at: new Date(nowMs + 1).toISOString(),
      },
    });
  }

  const userMessage = insertedRows.find((r) => r.role === "user");
  const assistantMessage = insertedRows.find((r) => r.role === "assistant");

  return NextResponse.json({ userMessage, assistantMessage });
}

export async function DELETE() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not configured." },
      { status: 503 }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

  const admin = isSupabaseSecretConfigured() ? createAdminClient() : supabase;
  const { error } = await admin
    .from("chat_messages")
    .delete()
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json(
      { error: "Could not clear Curl chat history." },
      { status: 400 }
    );
  }

  return NextResponse.json({ cleared: true });
}
