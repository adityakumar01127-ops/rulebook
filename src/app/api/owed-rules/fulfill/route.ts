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

  let body: { owedRuleId?: unknown; title?: unknown; timezone?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const owedRuleId =
    typeof body.owedRuleId === "string" ? body.owedRuleId.trim() : "";
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const reqTz = typeof body.timezone === "string" ? body.timezone.trim() : null;

  if (!UUID_RE.test(owedRuleId)) {
    return NextResponse.json({ error: "Invalid owed rule ID." }, { status: 400 });
  }
  if (title.length < 1 || title.length > 200) {
    return NextResponse.json(
      { error: "Rule title must be between 1 and 200 characters." },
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
  const { data, error } = await admin.rpc("fulfill_owed_rule", {
    p_user_id: user.id,
    p_owed_rule_id: owedRuleId,
    p_title: title,
    p_timezone: resolvedTz,
  });

  if (error) {
    return NextResponse.json(
      { error: error.message || "Could not fulfill owed rule." },
      { status: 400 }
    );
  }

  return NextResponse.json(data);
}
