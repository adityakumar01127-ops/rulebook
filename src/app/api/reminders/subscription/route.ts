import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured, isSupabaseSecretConfigured } from "@/lib/env";

interface RawPushSubscription {
  endpoint?: unknown;
  keys?: {
    p256dh?: unknown;
    auth?: unknown;
  };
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

  let body: { subscription?: RawPushSubscription };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const sub = body.subscription;
  const endpoint =
    typeof sub?.endpoint === "string" ? sub.endpoint.trim() : "";
  const p256dh =
    typeof sub?.keys?.p256dh === "string" ? sub.keys.p256dh.trim() : "";
  const auth = typeof sub?.keys?.auth === "string" ? sub.keys.auth.trim() : "";

  if (!endpoint.startsWith("https://") && !endpoint.startsWith("http://localhost")) {
    return NextResponse.json(
      { error: "Invalid push subscription endpoint." },
      { status: 400 }
    );
  }
  if (p256dh.length < 10 || auth.length < 8) {
    return NextResponse.json(
      { error: "Incomplete push subscription encryption keys." },
      { status: 400 }
    );
  }

  const userAgent = request.headers.get("user-agent") || null;
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("save_push_subscription", {
    p_user_id: user.id,
    p_endpoint: endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_user_agent: userAgent,
  });

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message || "Could not save push subscription." },
      { status: 400 }
    );
  }

  return NextResponse.json({
    subscription: {
      id: data.id,
      endpoint: data.endpoint,
      is_active: data.is_active,
      created_at: data.created_at,
    },
  });
}

export async function DELETE(request: NextRequest) {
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

  let body: { endpoint?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const endpoint =
    typeof body.endpoint === "string" ? body.endpoint.trim() : "";
  if (!endpoint) {
    return NextResponse.json(
      { error: "endpoint is required." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("remove_push_subscription", {
    p_user_id: user.id,
    p_endpoint: endpoint,
  });

  if (error) {
    return NextResponse.json(
      { error: error.message || "Could not remove push subscription." },
      { status: 400 }
    );
  }

  return NextResponse.json({ removed: Boolean(data) });
}
