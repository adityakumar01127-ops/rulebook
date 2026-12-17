import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured, isSupabaseSecretConfigured } from "@/lib/env";
import { isValidTimeZone } from "@/lib/date";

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
    action?: unknown;
    newTitle?: unknown;
    newDifficulty?: unknown;
    timezone?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const ruleId = typeof body.ruleId === "string" ? body.ruleId.trim() : "";
  const action = body.action === "continue" || body.action === "shrink" ? body.action : "";
  const newTitle = typeof body.newTitle === "string" ? body.newTitle.trim() : null;
  const newDifficulty =
    body.newDifficulty !== undefined && body.newDifficulty !== null
      ? Number(body.newDifficulty)
      : null;
  const reqTz = typeof body.timezone === "string" ? body.timezone.trim() : null;

  if (!UUID_RE.test(ruleId)) {
    return NextResponse.json({ error: "Invalid rule ID." }, { status: 400 });
  }
  if (!action) {
    return NextResponse.json(
      { error: "Action must be 'continue' or 'shrink'." },
      { status: 400 }
    );
  }
  if (action === "shrink" && (!newTitle || newTitle.length < 1 || newTitle.length > 200)) {
    return NextResponse.json(
      { error: "Shrunk rule wording must be between 1 and 200 characters." },
      { status: 400 }
    );
  }
  if (
    newDifficulty !== null &&
    (!Number.isInteger(newDifficulty) || newDifficulty < 1 || newDifficulty > 5)
  ) {
    return NextResponse.json(
      { error: "Difficulty must be an integer between 1 and 5." },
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
  const { data, error } = await admin.rpc("review_penalty_rule", {
    p_user_id: user.id,
    p_rule_id: ruleId,
    p_action: action,
    p_new_title: newTitle,
    p_new_difficulty: newDifficulty,
    p_timezone: resolvedTz,
  });

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message || "Could not update penalty rule." },
      { status: 400 }
    );
  }

  return NextResponse.json(data);
}
