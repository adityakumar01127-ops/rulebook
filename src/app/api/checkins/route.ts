import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured, isSupabaseSecretConfigured } from "@/lib/env";
import { getTodayInTimeZone, isValidTimeZone } from "@/lib/date";
import { getCurlPraiseForCheckin } from "@/lib/rewards";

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
    status?: unknown;
    note?: unknown;
    timezone?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const ruleId = typeof body.ruleId === "string" ? body.ruleId.trim() : "";
  const checkinDate =
    typeof body.checkinDate === "string" ? body.checkinDate.trim() : "";
  const status = body.status;
  const rawNote = typeof body.note === "string" ? body.note.trim() : null;
  const reqTimezone =
    typeof body.timezone === "string" ? body.timezone.trim() : null;

  if (!UUID_RE.test(ruleId)) {
    return NextResponse.json({ error: "Invalid rule ID." }, { status: 400 });
  }

  if (status !== "done" && status !== "missed") {
    return NextResponse.json(
      { error: "Status must be 'done' or 'missed'." },
      { status: 400 }
    );
  }

  if (rawNote && rawNote.length > 500) {
    return NextResponse.json(
      { error: "Note must be 500 characters or fewer." },
      { status: 400 }
    );
  }

  const metaTz =
    typeof user.user_metadata?.timezone === "string" &&
    isValidTimeZone(user.user_metadata.timezone)
      ? user.user_metadata.timezone
      : null;

  let resolvedTz = metaTz;
  if (!resolvedTz) {
    resolvedTz = isValidTimeZone(reqTimezone) ? reqTimezone : "UTC";
    if (isValidTimeZone(reqTimezone)) {
      await supabase.auth.updateUser({ data: { timezone: reqTimezone } });
    }
  }

  const serverToday = getTodayInTimeZone(resolvedTz);
  if (checkinDate !== serverToday) {
    return NextResponse.json(
      {
        error: `Done/missed check-ins can only be added or edited for today (${serverToday}).`,
        today: serverToday,
      },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  const { data: rpcData, error: rpcError } = await admin.rpc("record_checkin", {
    p_user_id: user.id,
    p_rule_id: ruleId,
    p_checkin_date: serverToday,
    p_status: status,
    p_note: rawNote || null,
    p_timezone: resolvedTz,
  });

  if (rpcError || !rpcData) {
    return NextResponse.json(
      { error: rpcError?.message || "Could not save check-in." },
      { status: 400 }
    );
  }

  const { data: owedRules } = await admin
    .from("owed_rules")
    .select("*")
    .eq("user_id", user.id)
    .eq("status", "open")
    .order("created_at", { ascending: true });

  const result = rpcData as {
    checkin: Record<string, unknown>;
    rewards: Record<string, unknown>;
    token_refunded: boolean;
    penalty_kept_count?: number;
    penalty_completed?: boolean;
  };

  return NextResponse.json({
    checkin: result.checkin,
    rewards: result.rewards,
    tokenRefunded: Boolean(result.token_refunded),
    penaltyKeptCount: Number(result.penalty_kept_count ?? 0),
    penaltyCompleted: Boolean(result.penalty_completed),
    owedRules: owedRules ?? [],
    today: serverToday,
    praise: status === "done" ? getCurlPraiseForCheckin(ruleId, serverToday) : null,
  });
}
