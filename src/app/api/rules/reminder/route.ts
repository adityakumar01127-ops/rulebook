import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured, isSupabaseSecretConfigured } from "@/lib/env";
import { isValidTimeZone } from "@/lib/date";
import { isValidHHMM } from "@/lib/reminders";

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
    enabled?: unknown;
    reminderTime?: unknown;
    timezone?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const ruleId = typeof body.ruleId === "string" ? body.ruleId.trim() : "";
  const enabled = Boolean(body.enabled);
  const reminderTime =
    typeof body.reminderTime === "string" ? body.reminderTime.trim() : null;

  if (!ruleId) {
    return NextResponse.json({ error: "ruleId is required." }, { status: 400 });
  }
  if (reminderTime && !isValidHHMM(reminderTime)) {
    return NextResponse.json(
      { error: "Reminder time must use 24-hour HH:MM format." },
      { status: 400 }
    );
  }
  if (enabled && !reminderTime) {
    return NextResponse.json(
      { error: "Choose a reminder time in HH:MM format." },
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
  const { data, error } = await admin.rpc("set_rule_reminder", {
    p_user_id: user.id,
    p_rule_id: ruleId,
    p_enabled: enabled,
    p_reminder_time: reminderTime,
    p_timezone: timezone,
  });

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message || "Could not update rule reminder." },
      { status: 400 }
    );
  }

  return NextResponse.json({ rule: data });
}
