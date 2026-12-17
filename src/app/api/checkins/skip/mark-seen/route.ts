import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured, isSupabaseSecretConfigured } from "@/lib/env";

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

  let body: { checkinIds?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const checkinIds = Array.isArray(body.checkinIds)
    ? body.checkinIds.filter(
        (id): id is string => typeof id === "string" && UUID_RE.test(id)
      )
    : [];

  if (checkinIds.length === 0) {
    return NextResponse.json({ marked: 0 });
  }

  const admin = createAdminClient();
  const { data } = await admin.rpc("mark_declined_skips_seen", {
    p_user_id: user.id,
    p_checkin_ids: checkinIds,
  });

  return NextResponse.json({ marked: Number(data ?? 0) });
}
