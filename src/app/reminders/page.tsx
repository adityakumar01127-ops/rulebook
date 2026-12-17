import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedContext } from "@/lib/server-context";
import { isSupabaseSecretConfigured } from "@/lib/env";
import { getDefaultRewards } from "@/lib/rewards";
import { getDefaultReminderSettings } from "@/lib/reminders";
import { SetupNotice } from "@/components/SetupNotice";
import { NotebookShell } from "@/components/NotebookShell";
import { RemindersClient } from "@/components/RemindersClient";
import { PageLoading } from "@/components/PageLoading";
import type {
  ReminderDelivery,
  ReminderSettings,
  Rule,
  RuleVersion,
  UserRewards,
} from "@/types/database";

async function RemindersContent() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !isSupabaseSecretConfigured()) {
    return <SetupNotice />;
  }

  const supabase = await createClient();
  const admin = createAdminClient();

  const [
    syncedRewardsRes,
    owedCountRes,
    settingsRes,
    rulesRes,
    versionsRes,
    subsRes,
    deliveriesRes,
  ] = await Promise.all([
    admin.rpc("sync_user_rewards", { p_user_id: ctx.user.id }),
    supabase
      .from("owed_rules")
      .select("id", { count: "exact", head: true })
      .eq("status", "open"),
    supabase
      .from("reminder_settings")
      .select("*")
      .eq("user_id", ctx.user.id)
      .maybeSingle(),
    supabase
      .from("rules")
      .select("*")
      .order("created_at", { ascending: false }),
    supabase
      .from("rule_versions")
      .select("*")
      .order("effective_from", { ascending: false }),
    supabase
      .from("push_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", ctx.user.id)
      .eq("is_active", true),
    supabase
      .from("reminder_deliveries")
      .select("*")
      .order("sent_at", { ascending: false })
      .limit(10),
  ]);

  const rewards =
    (syncedRewardsRes.data as UserRewards | null) ??
    getDefaultRewards(ctx.user.id);
  const settings =
    (settingsRes.data as ReminderSettings | null) ??
    getDefaultReminderSettings(ctx.user.id, ctx.timezone);
  const rules = (rulesRes.data ?? []) as Rule[];
  const ruleVersions = (versionsRes.data ?? []) as RuleVersion[];
  const deliveries = (deliveriesRes.data ?? []) as ReminderDelivery[];
  const vapidPublicKey =
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || "";

  const stateKey = [
    ctx.today,
    settings.enabled,
    settings.tone,
    settings.show_rule_on_lock_screen,
    settings.quiet_hours_enabled,
    settings.quiet_start,
    settings.quiet_end,
    subsRes.count ?? 0,
    ...rules.map(
      (r) =>
        `${r.id}:${r.status}:${r.reminder_enabled ?? false}:${r.reminder_time ?? ""}`
    ),
  ].join("|");

  return (
    <NotebookShell
      userEmail={ctx.user.email}
      userTimezone={
        typeof ctx.user.user_metadata?.timezone === "string"
          ? ctx.user.user_metadata.timezone
          : null
      }
      openOwedCount={owedCountRes.count ?? 0}
      rewards={rewards}
    >
      <RemindersClient
        key={stateKey}
        initialToday={ctx.today}
        initialSettings={settings}
        initialRules={rules}
        initialRuleVersions={ruleVersions}
        initialSubscriptionCount={subsRes.count ?? 0}
        initialDeliveries={deliveries}
        vapidPublicKey={vapidPublicKey}
      />
    </NotebookShell>
  );
}

export default function RemindersPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <RemindersContent />
    </Suspense>
  );
}
