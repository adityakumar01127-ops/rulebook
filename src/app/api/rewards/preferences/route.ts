import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured, isSupabaseSecretConfigured } from "@/lib/env";
import { PAPER_STYLES, PEN_COLORS, STICKERS } from "@/lib/rewards";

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

  let body: { penColor?: unknown; paperStyle?: unknown; sticker?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const penColor =
    typeof body.penColor === "string" ? body.penColor.trim() : "classic-blue";
  const paperStyle =
    typeof body.paperStyle === "string" ? body.paperStyle.trim() : "cream-lined";
  const sticker =
    typeof body.sticker === "string" && body.sticker.trim()
      ? body.sticker.trim()
      : null;

  if (!PEN_COLORS.some((p) => p.id === penColor)) {
    return NextResponse.json({ error: "Invalid pen color." }, { status: 400 });
  }
  if (!PAPER_STYLES.some((p) => p.id === paperStyle)) {
    return NextResponse.json({ error: "Invalid paper style." }, { status: 400 });
  }
  if (sticker && !STICKERS.some((s) => s.id === sticker)) {
    return NextResponse.json({ error: "Invalid sticker." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("update_reward_preferences", {
    p_user_id: user.id,
    p_pen_color: penColor,
    p_paper_style: paperStyle,
    p_sticker: sticker,
  });

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message || "Could not update reward preferences." },
      { status: 400 }
    );
  }

  return NextResponse.json({ rewards: data });
}
