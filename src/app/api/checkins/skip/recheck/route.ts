import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured, isSupabaseSecretConfigured } from "@/lib/env";
import {
  addDaysToDateKey,
  getTodayInTimeZone,
  isValidTimeZone,
} from "@/lib/date";
import { evaluateSkipWithCurl } from "@/lib/curl-skip";
import type { Checkin, Rule } from "@/types/database";

const MAX_RECHECK_PER_REQUEST = 3;

export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured() || !isSupabaseSecretConfigured()) {
    return NextResponse.json(
      { error: "Supabase server configuration is incomplete." },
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

  let reqTz: string | null = null;
  try {
    const body = (await request.json()) as { timezone?: unknown };
    reqTz = typeof body?.timezone === "string" ? body.timezone.trim() : null;
  } catch {
    // Optional body
  }

  const metaTz =
    typeof user.user_metadata?.timezone === "string" &&
    isValidTimeZone(user.user_metadata.timezone)
      ? user.user_metadata.timezone
      : null;
  const resolvedTz = metaTz || (isValidTimeZone(reqTz) ? reqTz : "UTC");
  const serverToday = getTodayInTimeZone(resolvedTz);
  const windowStart = addDaysToDateKey(serverToday, -7);

  const admin = createAdminClient();

  await admin.rpc("expire_stale_pending_skips", {
    p_user_id: user.id,
    p_timezone: resolvedTz,
  });

  const { data: pendingRows } = await admin
    .from("checkins")
    .select("*")
    .eq("user_id", user.id)
    .eq("status", "pending_skip")
    .eq("skip_verdict", "pending")
    .gte("checkin_date", windowStart)
    .lte("checkin_date", serverToday)
    .order("checkin_date", { ascending: false })
    .limit(MAX_RECHECK_PER_REQUEST);

  const pending = (pendingRows ?? []) as Checkin[];
  if (pending.length === 0) {
    return NextResponse.json({ checked: 0, stillUnavailable: false, updated: [] });
  }

  const ruleIds = Array.from(new Set(pending.map((p) => p.rule_id)));
  const { data: ruleRows } = await admin
    .from("rules")
    .select("*")
    .eq("user_id", user.id)
    .in("id", ruleIds);
  const ruleMap = new Map(((ruleRows ?? []) as Rule[]).map((r) => [r.id, r]));

  const updated: Checkin[] = [];
  let stillUnavailable = false;

  for (const item of pending) {
    const rule = ruleMap.get(item.rule_id);
    const ruleTitle = item.rule_title_snapshot || rule?.title || "Rule";
    const ruleDifficulty =
      item.rule_difficulty_snapshot || rule?.difficulty || 2;

    const evalResult = await evaluateSkipWithCurl({
      ruleTitle,
      difficulty: ruleDifficulty,
      checkinDate: item.checkin_date,
      reason: item.skip_reason || "Skipped",
      isPastAppeal: item.checkin_date < serverToday,
    });

    if (evalResult.outcome === "unavailable") {
      stillUnavailable = true;
      break;
    }

    if (evalResult.outcome === "approved" || evalResult.outcome === "danger") {
      const { data: rpcData } = await admin.rpc("record_skip_checkin", {
        p_user_id: user.id,
        p_rule_id: item.rule_id,
        p_checkin_date: item.checkin_date,
        p_status: "skipped",
        p_skip_reason: item.skip_reason,
        p_skip_category: evalResult.category,
        p_skip_verdict:
          evalResult.outcome === "danger" ? "danger_approved" : "approved",
        p_skip_reply: evalResult.reply,
        p_is_honest_override: false,
        p_override_note: null,
        p_declined_seen_at: null,
        p_timezone: resolvedTz,
      });
      if (rpcData && (rpcData as { checkin?: Checkin }).checkin) {
        updated.push((rpcData as { checkin: Checkin }).checkin);
      }
    } else if (evalResult.outcome === "declined") {
      // Leave declined_seen_at null until rendered to user; UI calls mark-seen when user views it
      const { data: rpcData } = await admin.rpc("record_skip_checkin", {
        p_user_id: user.id,
        p_rule_id: item.rule_id,
        p_checkin_date: item.checkin_date,
        p_status: "pending_skip",
        p_skip_reason: item.skip_reason,
        p_skip_category: evalResult.category,
        p_skip_verdict: "declined",
        p_skip_reply: evalResult.reply,
        p_is_honest_override: false,
        p_override_note: null,
        p_declined_seen_at: null,
        p_timezone: resolvedTz,
      });
      if (rpcData && (rpcData as { checkin?: Checkin }).checkin) {
        updated.push((rpcData as { checkin: Checkin }).checkin);
      }
    }
  }

  return NextResponse.json({
    checked: updated.length,
    stillUnavailable,
    updated,
  });
}
