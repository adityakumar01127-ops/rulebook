import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured, isSupabaseSecretConfigured } from "@/lib/env";
import { isValidTimeZone } from "@/lib/date";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const VALID_ACTIONS = new Set([
  "edit",
  "pause",
  "resume",
  "retire",
  "harmful_stop",
  "restore",
]);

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
    action?: unknown;
    title?: unknown;
    difficulty?: unknown;
    reason?: unknown;
    timezone?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const ruleId = typeof body.ruleId === "string" ? body.ruleId.trim() : "";
  const action = typeof body.action === "string" ? body.action.trim() : "";
  const title = typeof body.title === "string" ? body.title.trim() : null;
  const difficulty =
    body.difficulty !== undefined && body.difficulty !== null
      ? Number(body.difficulty)
      : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : null;
  const reqTz = typeof body.timezone === "string" ? body.timezone.trim() : null;

  if (!UUID_RE.test(ruleId)) {
    return NextResponse.json({ error: "Invalid rule ID." }, { status: 400 });
  }
  if (!VALID_ACTIONS.has(action)) {
    return NextResponse.json({ error: "Invalid lifecycle action." }, { status: 400 });
  }
  if (title !== null && (title.length < 1 || title.length > 200)) {
    return NextResponse.json(
      { error: "Rule title must be between 1 and 200 characters." },
      { status: 400 }
    );
  }
  if (
    difficulty !== null &&
    (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 5)
  ) {
    return NextResponse.json(
      { error: "Difficulty must be an integer between 1 and 5." },
      { status: 400 }
    );
  }
  if (action === "retire" && (!reason || reason.length < 2 || reason.length > 300)) {
    return NextResponse.json(
      { error: "Please share a short reason (2–300 characters) when retiring a rule." },
      { status: 400 }
    );
  }

  const metaTz =
    typeof user.user_metadata?.timezone === "string" &&
    isValidTimeZone(user.user_metadata.timezone)
      ? user.user_metadata.timezone
      : null;
  const resolvedTz = metaTz || (isValidTimeZone(reqTz) ? reqTz : "UTC");

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("schedule_rule_change", {
    p_user_id: user.id,
    p_rule_id: ruleId,
    p_action: action,
    p_title: title,
    p_difficulty: difficulty,
    p_reason: reason,
    p_timezone: resolvedTz,
  });

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message || "Could not update rule." },
      { status: 400 }
    );
  }

  return NextResponse.json(data);
}
