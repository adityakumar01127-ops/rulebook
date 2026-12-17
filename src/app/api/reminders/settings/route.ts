import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured, isSupabaseSecretConfigured } from "@/lib/env";
import { isValidTimeZone } from "@/lib/date";
import { getDefaultReminderSettings, isValidHHMM } from "@/lib/reminders";

export async function GET() {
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

  const { data } = await supabase
    .from("reminder_settings")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();

  const metaTz =
    typeof user.user_metadata?.timezone === "string" &&
    isValidTimeZone(user.user_metadata.timezone)
      ? user.user_metadata.timezone
      : "UTC";

  return NextResponse.json({
    settings: data ?? getDefaultReminderSettings(user.id, metaTz),
  });
}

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
    enabled?: unknown;
    tone?: unknown;
    showRuleOnLockScreen?: unknown;
    quietHoursEnabled?: unknown;
    quietStart?: unknown;
    quietEnd?: unknown;
    timezone?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const enabled = Boolean(body.enabled);
  const tone = body.tone === "challenge" ? "challenge" : "gentle";
  const showRuleOnLockScreen = Boolean(body.showRuleOnLockScreen);
  const quietHoursEnabled = Boolean(body.quietHoursEnabled);
  const quietStart =
    typeof body.quietStart === "string" ? body.quietStart.trim() : "22:00";
  const quietEnd =
    typeof body.quietEnd === "string" ? body.quietEnd.trim() : "07:00";

  if (!isValidHHMM(quietStart) || !isValidHHMM(quietEnd)) {
    return NextResponse.json(
      { error: "Quiet hours must use 24-hour HH:MM format." },
      { status: 400 }
    );
  }

  const reqTz =
    typeof body.timezone === "string" && isValidTimeZone(body.timezone)
      ? body.timezone.trim()
      : null;
  const metaTz =
    typeof user.user_metadata?.timezone === "string" &&
    isValidTimeZone(user.user_metadata.timezone)
      ? user.user_metadata.timezone
      : null;
  const timezone = reqTz || metaTz || "UTC";

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("upsert_reminder_settings", {
    p_user_id: user.id,
    p_enabled: enabled,
    p_tone: tone,
    p_show_rule_on_lock_screen: showRuleOnLockScreen,
    p_quiet_hours_enabled: quietHoursEnabled,
    p_quiet_start: quietStart,
    p_quiet_end: quietEnd,
    p_timezone: timezone,
  });

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message || "Could not save reminder settings." },
      { status: 400 }
    );
  }

  return NextResponse.json({ settings: data });
}
