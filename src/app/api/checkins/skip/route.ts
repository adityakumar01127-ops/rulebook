import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured, isSupabaseSecretConfigured } from "@/lib/env";
import {
  diffDaysBetweenKeys,
  getTodayInTimeZone,
  isValidTimeZone,
} from "@/lib/date";
import { evaluateSkipWithCurl } from "@/lib/curl-skip";
import {
  getCrisisResourcesForCountry,
  inferCountryCode,
} from "@/lib/crisis-resources";
import type { Checkin, Rule } from "@/types/database";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

  let body: {
    ruleId?: unknown;
    checkinDate?: unknown;
    mode?: unknown;
    reason?: unknown;
    overrideNote?: unknown;
    timezone?: unknown;
    locale?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const ruleId = typeof body.ruleId === "string" ? body.ruleId.trim() : "";
  const checkinDate =
    typeof body.checkinDate === "string" ? body.checkinDate.trim() : "";
  const mode =
    body.mode === "accept_miss" || body.mode === "override"
      ? body.mode
      : "evaluate";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const overrideNote =
    typeof body.overrideNote === "string" ? body.overrideNote.trim() : "";
  const reqTz = typeof body.timezone === "string" ? body.timezone.trim() : null;
  const reqLocale = typeof body.locale === "string" ? body.locale.trim() : null;

  if (!UUID_RE.test(ruleId)) {
    return NextResponse.json({ error: "Invalid rule ID." }, { status: 400 });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkinDate)) {
    return NextResponse.json({ error: "Invalid check-in date." }, { status: 400 });
  }

  const metaTz =
    typeof user.user_metadata?.timezone === "string" &&
    isValidTimeZone(user.user_metadata.timezone)
      ? user.user_metadata.timezone
      : null;
  const resolvedTz = metaTz || (isValidTimeZone(reqTz) ? reqTz : "UTC");
  const serverToday = getTodayInTimeZone(resolvedTz);
  const ageDays = diffDaysBetweenKeys(serverToday, checkinDate);

  if (!Number.isFinite(ageDays) || ageDays < 0) {
    return NextResponse.json(
      { error: "Cannot skip or appeal a future date." },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  await admin.rpc("expire_stale_pending_skips", {
    p_user_id: user.id,
    p_timezone: resolvedTz,
  });

  const [ruleRes, existingRes] = await Promise.all([
    admin
      .from("rules")
      .select("*")
      .eq("id", ruleId)
      .eq("user_id", user.id)
      .maybeSingle(),
    admin
      .from("checkins")
      .select("*")
      .eq("rule_id", ruleId)
      .eq("checkin_date", checkinDate)
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  const rule = ruleRes.data as Rule | null;
  const existing = existingRes.data as Checkin | null;

  if (!rule) {
    return NextResponse.json({ error: "Rule not found." }, { status: 404 });
  }

  if (ageDays > 0 && !existing) {
    return NextResponse.json(
      { error: "Past appeals are only allowed on existing missed check-ins." },
      { status: 403 }
    );
  }

  if (ageDays > 7 && existing?.status !== "pending_skip") {
    return NextResponse.json(
      { error: "Past appeals are only allowed within 7 days of a miss." },
      { status: 403 }
    );
  }

  if (ageDays > 7 && existing?.status === "pending_skip" && mode === "evaluate") {
    return NextResponse.json(
      {
        error:
          "This pending skip is older than 7 days. Please accept the miss or use the honest override.",
      },
      { status: 403 }
    );
  }

  // Handle "Accept the miss"
  if (mode === "accept_miss") {
    const { data: rpcData, error: rpcError } = await admin.rpc(
      "record_skip_checkin",
      {
        p_user_id: user.id,
        p_rule_id: ruleId,
        p_checkin_date: checkinDate,
        p_status: "missed",
        p_skip_reason: reason || existing?.skip_reason || null,
        p_skip_category: existing?.skip_category || null,
        p_skip_verdict: "declined",
        p_skip_reply: existing?.skip_reply || "Accepted as a miss.",
        p_is_honest_override: false,
        p_override_note: null,
        p_declined_seen_at: null,
        p_timezone: resolvedTz,
      }
    );

    if (rpcError || !rpcData) {
      return NextResponse.json(
        { error: rpcError?.message || "Could not record miss." },
        { status: 400 }
      );
    }

    const { data: owedRules } = await admin
      .from("owed_rules")
      .select("*")
      .eq("user_id", user.id)
      .eq("status", "open")
      .order("created_at", { ascending: true });

    return NextResponse.json({
      outcome: "missed",
      checkin: (rpcData as { checkin: Checkin }).checkin,
      rewards: (rpcData as { rewards: unknown }).rewards,
      owedRules: owedRules ?? [],
    });
  }

  // Handle "Override with 'I am being honest'"
  if (mode === "override") {
    if (!overrideNote.toLowerCase().includes("i am being honest")) {
      return NextResponse.json(
        {
          error:
            'To override, please include the phrase "I am being honest" in your written note.',
        },
        { status: 400 }
      );
    }
    if (overrideNote.length > 500) {
      return NextResponse.json(
        { error: "Override note must be 500 characters or fewer." },
        { status: 400 }
      );
    }

    const finalReason = reason || existing?.skip_reason || "Honest override";
    const { data: rpcData, error: rpcError } = await admin.rpc(
      "record_skip_checkin",
      {
        p_user_id: user.id,
        p_rule_id: ruleId,
        p_checkin_date: checkinDate,
        p_status: "skipped",
        p_skip_reason: finalReason.slice(0, 300),
        p_skip_category: existing?.skip_category || "honest override",
        p_skip_verdict: "overridden",
        p_skip_reply:
          existing?.skip_reply || "Recorded with your honest override.",
        p_is_honest_override: true,
        p_override_note: overrideNote,
        p_declined_seen_at: null,
        p_timezone: resolvedTz,
      }
    );

    if (rpcError || !rpcData) {
      return NextResponse.json(
        { error: rpcError?.message || "Could not record honest override." },
        { status: 400 }
      );
    }

    const { data: owedRules } = await admin
      .from("owed_rules")
      .select("*")
      .eq("user_id", user.id)
      .eq("status", "open")
      .order("created_at", { ascending: true });

    const resObj = rpcData as {
      checkin: Checkin;
      rewards: unknown;
      token_refunded: boolean;
      kept_replacement_rule: boolean;
    };

    return NextResponse.json({
      outcome: "overridden",
      checkin: resObj.checkin,
      rewards: resObj.rewards,
      tokenRefunded: Boolean(resObj.token_refunded),
      keptReplacementRule: Boolean(resObj.kept_replacement_rule),
      owedRules: owedRules ?? [],
    });
  }

  // Evaluate with Curl
  if (reason.length < 3 || reason.length > 300) {
    return NextResponse.json(
      { error: "Please share a short reason (3–300 characters)." },
      { status: 400 }
    );
  }

  const ruleTitle = existing?.rule_title_snapshot || rule.title;
  const ruleDifficulty = existing?.rule_difficulty_snapshot || rule.difficulty;

  const evalResult = await evaluateSkipWithCurl({
    ruleTitle,
    difficulty: ruleDifficulty,
    checkinDate,
    reason,
    isPastAppeal: ageDays > 0,
  });

  if (evalResult.outcome === "approved" || evalResult.outcome === "danger") {
    const verdict =
      evalResult.outcome === "danger" ? "danger_approved" : "approved";
    const { data: rpcData, error: rpcError } = await admin.rpc(
      "record_skip_checkin",
      {
        p_user_id: user.id,
        p_rule_id: ruleId,
        p_checkin_date: checkinDate,
        p_status: "skipped",
        p_skip_reason: reason,
        p_skip_category: evalResult.category,
        p_skip_verdict: verdict,
        p_skip_reply: evalResult.reply,
        p_is_honest_override: false,
        p_override_note: null,
        p_declined_seen_at: null,
        p_timezone: resolvedTz,
      }
    );

    if (rpcError || !rpcData) {
      return NextResponse.json(
        { error: rpcError?.message || "Could not record approved skip." },
        { status: 400 }
      );
    }

    const { data: owedRules } = await admin
      .from("owed_rules")
      .select("*")
      .eq("user_id", user.id)
      .eq("status", "open")
      .order("created_at", { ascending: true });

    const resObj = rpcData as {
      checkin: Checkin;
      rewards: unknown;
      token_refunded: boolean;
      kept_replacement_rule: boolean;
    };

    const countryCode = inferCountryCode({
      headerCountry:
        request.headers.get("x-vercel-ip-country") ||
        request.headers.get("cf-ipcountry"),
      locale: reqLocale || request.headers.get("accept-language"),
      timezone: resolvedTz,
    });

    return NextResponse.json({
      outcome: evalResult.outcome,
      reply: evalResult.reply,
      category: evalResult.category,
      checkin: resObj.checkin,
      rewards: resObj.rewards,
      tokenRefunded: Boolean(resObj.token_refunded),
      keptReplacementRule: Boolean(resObj.kept_replacement_rule),
      owedRules: owedRules ?? [],
      crisisResources:
        evalResult.outcome === "danger"
          ? getCrisisResourcesForCountry(countryCode)
          : null,
    });
  }

  if (evalResult.outcome === "unavailable") {
    const { data: rpcData, error: rpcError } = await admin.rpc(
      "record_skip_checkin",
      {
        p_user_id: user.id,
        p_rule_id: ruleId,
        p_checkin_date: checkinDate,
        p_status: "pending_skip",
        p_skip_reason: reason,
        p_skip_category: "pending review",
        p_skip_verdict: "pending",
        p_skip_reply:
          "Curl couldn't review this right now. Saved as pending with no penalty.",
        p_is_honest_override: false,
        p_override_note: null,
        p_declined_seen_at: null,
        p_timezone: resolvedTz,
      }
    );

    if (rpcError || !rpcData) {
      return NextResponse.json(
        { error: rpcError?.message || "Could not save pending skip." },
        { status: 400 }
      );
    }

    const { data: owedRules } = await admin
      .from("owed_rules")
      .select("*")
      .eq("user_id", user.id)
      .eq("status", "open")
      .order("created_at", { ascending: true });

    const resObj = rpcData as { checkin: Checkin; rewards: unknown };

    return NextResponse.json({
      outcome: "pending",
      reply:
        "Curl is unavailable right now. Your skip is saved as pending with no penalty and will be re-checked when Curl is back.",
      checkin: resObj.checkin,
      rewards: resObj.rewards,
      owedRules: owedRules ?? [],
    });
  }

  // Declined: if an existing pending_skip is being re-evaluated with new detail, update verdict & start 48h seen timer
  if (existing?.status === "pending_skip") {
    const { data: rpcData } = await admin.rpc("record_skip_checkin", {
      p_user_id: user.id,
      p_rule_id: ruleId,
      p_checkin_date: checkinDate,
      p_status: "pending_skip",
      p_skip_reason: reason,
      p_skip_category: evalResult.category,
      p_skip_verdict: "declined",
      p_skip_reply: evalResult.reply,
      p_is_honest_override: false,
      p_override_note: null,
      p_declined_seen_at: new Date().toISOString(),
      p_timezone: resolvedTz,
    });

    return NextResponse.json({
      outcome: "declined",
      reply: evalResult.reply,
      category: evalResult.category,
      checkin: (rpcData as { checkin?: Checkin } | null)?.checkin ?? existing,
    });
  }

  return NextResponse.json({
    outcome: "declined",
    reply: evalResult.reply,
    category: evalResult.category,
  });
}
