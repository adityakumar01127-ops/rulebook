import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getCronSecret,
  isSupabaseConfigured,
  isSupabaseSecretConfigured,
  isWebPushConfigured,
} from "@/lib/env";
import {
  buildWebPushPayload,
  pickReminderMessage,
  resolveEffectiveReminderTone,
  type DueReminderRule,
} from "@/lib/reminders";
import {
  sendWebPushToSubscriptions,
  type ActivePushSubscription,
} from "@/lib/push-server";
import type { ReminderTone } from "@/types/database";

interface CandidateBatch {
  user_id: string;
  delivery_date: string;
  timezone: string;
  tone: ReminderTone;
  show_rule_on_lock_screen: boolean;
  sent_today: number;
  yesterday_message_keys: string[] | null;
  today_message_keys: string[] | null;
  due_rules: DueReminderRule[];
  subscriptions: ActivePushSubscription[];
}

function isAuthorizedCronRequest(request: NextRequest): boolean {
  const expected = getCronSecret();
  if (!expected) return false;

  const headerSecret = request.headers.get("x-cron-secret")?.trim();
  const authHeader = request.headers.get("authorization")?.trim();
  const bearerSecret = authHeader?.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : null;

  const provided = headerSecret || bearerSecret || "";
  if (!provided || provided.length !== expected.length) return false;

  return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

export const maxDuration = 60;

async function handleDispatch(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  if (!isSupabaseConfigured() || !isSupabaseSecretConfigured()) {
    return NextResponse.json(
      { error: "Supabase server configuration is incomplete." },
      { status: 503 }
    );
  }
  if (!isWebPushConfigured()) {
    return NextResponse.json(
      { error: "Web Push VAPID keys are not configured." },
      { status: 503 }
    );
  }

  const admin = createAdminClient();
  const { data: rawBatches, error: candError } = await admin.rpc(
    "get_due_reminder_candidates"
  );

  if (candError) {
    return NextResponse.json(
      { error: candError.message || "Failed to load due reminders." },
      { status: 500 }
    );
  }

  const batches = Array.isArray(rawBatches)
    ? (rawBatches as CandidateBatch[])
    : [];

  let batchesProcessed = 0;
  let notificationsSent = 0;
  let deactivatedCount = 0;

  for (const batch of batches) {
    if (!batch.due_rules?.length || !batch.subscriptions?.length) continue;

    const anyAfterSkip = batch.due_rules.some((r) => r.after_skip);
    const effectiveTone = resolveEffectiveReminderTone({
      preferredTone: batch.tone,
      anyAfterSkip,
      ruleTitles: batch.due_rules.map((r) => r.title),
    });

    const excludedKeys = [
      ...(batch.yesterday_message_keys ?? []),
      ...(batch.today_message_keys ?? []),
    ];

    const template = pickReminderMessage({
      tone: effectiveTone,
      excludedKeys,
      seed: `${batch.user_id}:${batch.delivery_date}:${batch.sent_today + 1}:${batch.due_rules
        .map((r) => r.id)
        .join(",")}`,
    });

    const ruleIds = batch.due_rules.map((r) => r.id);
    const { data: delivery, error: claimErr } = await admin.rpc(
      "claim_reminder_delivery",
      {
        p_user_id: batch.user_id,
        p_delivery_date: batch.delivery_date,
        p_rule_ids: ruleIds,
        p_tone: effectiveTone,
        p_message_key: template.key,
        p_message_text: template.text,
      }
    );

    if (claimErr || !delivery) {
      // Another concurrent dispatch already claimed or hit the 3/day cap
      continue;
    }

    batchesProcessed += 1;
    const payload = buildWebPushPayload({
      rules: batch.due_rules,
      messageText: template.text,
      showRuleOnLockScreen: Boolean(batch.show_rule_on_lock_screen),
      deliveryDate: batch.delivery_date,
      notificationSeq: delivery.notification_seq,
    });

    const sendResult = await sendWebPushToSubscriptions({
      subscriptions: batch.subscriptions,
      payload,
    });
    notificationsSent += sendResult.sentCount;

    for (const exp of sendResult.expiredEndpoints) {
      await admin.rpc("deactivate_push_subscription", {
        p_endpoint: exp.endpoint,
        p_error: exp.error,
      });
      deactivatedCount += 1;
    }

    if (sendResult.sentCount > 0) {
      const expiredSet = new Set(sendResult.expiredEndpoints.map((e) => e.endpoint));
      const activeEndpoints = batch.subscriptions
        .map((s) => s.endpoint)
        .filter((ep) => !expiredSet.has(ep));
      if (activeEndpoints.length > 0) {
        await admin
          .from("push_subscriptions")
          .update({ last_used_at: new Date().toISOString() })
          .in("endpoint", activeEndpoints);
      }
    }
  }

  return NextResponse.json({
    ok: true,
    candidates: batches.length,
    batchesProcessed,
    notificationsSent,
    deactivatedCount,
  });
}

export async function POST(request: NextRequest) {
  return handleDispatch(request);
}

export async function GET(request: NextRequest) {
  return handleDispatch(request);
}
