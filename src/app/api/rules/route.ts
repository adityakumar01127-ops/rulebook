import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured, isSupabaseSecretConfigured } from "@/lib/env";
import { isValidTimeZone } from "@/lib/date";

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

  let body: { title?: unknown; difficulty?: unknown; timezone?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const difficulty = Number(body.difficulty);
  const reqTz = typeof body.timezone === "string" ? body.timezone.trim() : null;

  if (title.length < 1 || title.length > 200) {
    return NextResponse.json(
      { error: "Rule title must be between 1 and 200 characters." },
      { status: 400 }
    );
  }
  if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 5) {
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
  const { data, error } = await admin.rpc("create_rule_with_version", {
    p_user_id: user.id,
    p_title: title,
    p_difficulty: difficulty,
    p_timezone: resolvedTz,
  });

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message || "Could not create rule." },
      { status: 400 }
    );
  }

  return NextResponse.json(data);
}
