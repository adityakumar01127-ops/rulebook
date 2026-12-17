import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  isSupabaseConfigured,
  isSupabaseSecretConfigured,
  isWebPushConfigured,
} from "@/lib/env";
import { getTodayInTimeZone, isValidTimeZone } from "@/lib/date";
import {
  buildWebPushPayload,
  getDefaultReminderSettings,
  pickReminderMessage,
  resolveEffectiveReminderTone,
} from "@/lib/reminders";
import {
  sendWebPushToSubscriptions,
  type ActivePushSubscription,
} from "@/lib/push-server";
import type { ReminderSettings, Rule } from "@/types/database";

export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured() || !isSupabaseSecretConfigured()) {
    return NextResponse.json(
      { error: "Supabase server configuration is incomplete." },
      { status: 503 }
    );
  }
  if (!isWebPushConfigured()) {
    return NextResponse.json(
      { error: "Web Push VAPID keys are not configured on the server." },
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

  let body: { timezone?: unknown } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const timezone =
    typeof body.timezone === "string" && isValidTimeZone(body.timezone)
      ? body.timezone.trim()
      : "UTC";
  const today = getTodayInTimeZone(timezone);

  const admin = createAdminClient();
  const [settingsRes, subsRes, rulesRes] = await Promise.all([
    admin
      .from("reminder_settings")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle(),
    admin
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("user_id", user.id)
      .eq("is_active", true),
    admin
      .from("rules")
      .select("*")
      .eq("user_id", user.id)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(5),
  ]);

  const subscriptions = (subsRes.data ?? []) as ActivePushSubscription[];
  if (subscriptions.length === 0) {
    return NextResponse.json(
      { error: "Enable push notifications on this device first." },
      { status: 400 }
    );
  }

  const settings =
    (settingsRes.data as ReminderSettings | null) ??
    getDefaultReminderSettings(user.id, timezone);
  const rules = (rulesRes.data ?? []) as Rule[];
  const sampleRule = rules[0]
    ? { id: rules[0].id, title: rules[0].title }
    : { id: "today", title: "Your daily rule" };

  const effectiveTone = resolveEffectiveReminderTone({
    preferredTone: settings.tone,
    anyAfterSkip: false,
    ruleTitles: rules[0] ? [rules[0].title] : [],
  });

  const message = pickReminderMessage({
    tone: effectiveTone,
    seed: `test:${user.id}:${Date.now()}`,
  });

  const payload = buildWebPushPayload({
    rules: [sampleRule],
    messageText: message.text,
    showRuleOnLockScreen: settings.show_rule_on_lock_screen,
    deliveryDate: today,
    notificationSeq: 1,
  });

  const result = await sendWebPushToSubscriptions({
    subscriptions,
    payload,
  });

  for (const exp of result.expiredEndpoints) {
    await admin.rpc("deactivate_push_subscription", {
      p_endpoint: exp.endpoint,
      p_error: exp.error,
    });
  }

  if (result.sentCount === 0) {
    return NextResponse.json(
      {
        error:
          result.errors[0] ||
          "Could not deliver test notification to subscribed endpoints.",
      },
      { status: 502 }
    );
  }

  return NextResponse.json({
    sent: result.sentCount,
    failed: result.failedCount,
    previewTitle: payload.title,
    previewBody: payload.body,
    tone: effectiveTone,
  });
}
