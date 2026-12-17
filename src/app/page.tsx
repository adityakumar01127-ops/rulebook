import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedContext } from "@/lib/server-context";
import { isSupabaseSecretConfigured } from "@/lib/env";
import { addDaysToDateKey } from "@/lib/date";
import { getDefaultRewards } from "@/lib/rewards";
import { SetupNotice } from "@/components/SetupNotice";
import { NotebookShell } from "@/components/NotebookShell";
import { TodayClient } from "@/components/TodayClient";
import { PageLoading } from "@/components/PageLoading";
import type {
  Checkin,
  OwedRule,
  Rule,
  RuleVersion,
  UserRewards,
} from "@/types/database";

async function TodayContent() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !isSupabaseSecretConfigured()) {
    return <SetupNotice />;
  }

  const supabase = await createClient();
  const admin = createAdminClient();

  await admin.rpc("expire_stale_pending_skips", {
    p_user_id: ctx.user.id,
    p_timezone: ctx.timezone,
  });

  const { data: syncedRewards } = await admin.rpc("sync_user_rewards", {
    p_user_id: ctx.user.id,
  });

  const thirtyDaysAgo = addDaysToDateKey(ctx.today, -30);

  const [
    rulesRes,
    versionsRes,
    todayCheckinsRes,
    priorCheckinsRes,
    allDoneRes,
    pendingSkipsRes,
    owedRes,
  ] = await Promise.all([
    supabase
      .from("rules")
      .select("*")
      .order("created_at", { ascending: false }),
    supabase
      .from("rule_versions")
      .select("*")
      .order("effective_from", { ascending: false }),
    supabase
      .from("checkins")
      .select("*")
      .eq("checkin_date", ctx.today),
    supabase
      .from("checkins")
      .select("*")
      .gte("checkin_date", thirtyDaysAgo)
      .lt("checkin_date", ctx.today),
    supabase
      .from("checkins")
      .select("rule_id")
      .eq("status", "done"),
    supabase
      .from("checkins")
      .select("*")
      .eq("status", "pending_skip")
      .order("checkin_date", { ascending: false }),
    supabase
      .from("owed_rules")
      .select("*")
      .eq("status", "open")
      .order("created_at", { ascending: true }),
  ]);

  const rules = (rulesRes.data ?? []) as Rule[];
  const ruleVersions = (versionsRes.data ?? []) as RuleVersion[];
  const todayCheckins = (todayCheckinsRes.data ?? []) as Checkin[];
  const priorCheckins = (priorCheckinsRes.data ?? []) as Checkin[];
  const pendingSkips = (pendingSkipsRes.data ?? []) as Checkin[];
  const openOwedRules = (owedRes.data ?? []) as OwedRule[];
  const rewards =
    (syncedRewards as UserRewards | null) ?? getDefaultRewards(ctx.user.id);

  const penaltyKeptCounts: Record<string, number> = {};
  for (const row of (allDoneRes.data ?? []) as { rule_id: string }[]) {
    penaltyKeptCounts[row.rule_id] = (penaltyKeptCounts[row.rule_id] ?? 0) + 1;
  }

  const stateKey = [
    ctx.today,
    ...rules.map(
      (r) =>
        `${r.id}:${r.status}:${r.rule_type}:${r.penalty_review_due_date ?? ""}:${r.updated_at}`
    ),
    ...ruleVersions.map((v) => `${v.id}:${v.effective_from}:${v.status}:${v.title}:${v.difficulty}`),
    ...todayCheckins.map((c) => `${c.id}:${c.status}:${c.updated_at}`),
    ...pendingSkips.map((p) => `${p.id}:${p.skip_verdict}:${p.updated_at}`),
    ...openOwedRules.map((o) => `${o.id}:${o.status}`),
    `${rewards.relief_tokens}:${rewards.max_kept_ever}:${rewards.selected_pen_color}:${rewards.selected_paper_style}:${rewards.selected_sticker ?? ""}`,
  ].join("|");

  return (
    <NotebookShell
      userEmail={ctx.user.email}
      userTimezone={
        typeof ctx.user.user_metadata?.timezone === "string"
          ? ctx.user.user_metadata.timezone
          : null
      }
      openOwedCount={openOwedRules.length}
      rewards={rewards}
    >
      <TodayClient
        key={stateKey}
        initialToday={ctx.today}
        initialRules={rules}
        initialRuleVersions={ruleVersions}
        initialTodayCheckins={todayCheckins}
        initialPriorCheckins={priorCheckins}
        initialPenaltyKeptCounts={penaltyKeptCounts}
        initialPendingSkips={pendingSkips}
        initialOpenOwedRules={openOwedRules}
        initialRewards={rewards}
      />
    </NotebookShell>
  );
}

export default function TodayPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <TodayContent />
    </Suspense>
  );
}
