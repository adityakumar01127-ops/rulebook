import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedContext } from "@/lib/server-context";
import { isSupabaseSecretConfigured } from "@/lib/env";
import { getDefaultRewards } from "@/lib/rewards";
import { SetupNotice } from "@/components/SetupNotice";
import { NotebookShell } from "@/components/NotebookShell";
import { AllRulesClient } from "@/components/AllRulesClient";
import { PageLoading } from "@/components/PageLoading";
import type {
  OwedRule,
  Rule,
  RuleVersion,
  UserRewards,
} from "@/types/database";

async function RulesContent() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !isSupabaseSecretConfigured()) {
    return <SetupNotice />;
  }

  const supabase = await createClient();
  const admin = createAdminClient();
  const { data: syncedRewards } = await admin.rpc("sync_user_rewards", {
    p_user_id: ctx.user.id,
  });

  const [rulesRes, versionsRes, allDoneRes, owedRes] = await Promise.all([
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
      .select("rule_id")
      .eq("status", "done"),
    supabase
      .from("owed_rules")
      .select("*")
      .order("created_at", { ascending: false }),
  ]);

  const rules = (rulesRes.data ?? []) as Rule[];
  const ruleVersions = (versionsRes.data ?? []) as RuleVersion[];
  const owedRules = (owedRes.data ?? []) as OwedRule[];
  const openCount = owedRules.filter((o) => o.status === "open").length;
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
    ...ruleVersions.map(
      (v) => `${v.id}:${v.effective_from}:${v.status}:${v.title}:${v.difficulty}`
    ),
    ...owedRules.map((o) => `${o.id}:${o.status}`),
    `${rewards.relief_tokens}:${rewards.max_kept_ever}`,
  ].join("|");

  return (
    <NotebookShell
      userEmail={ctx.user.email}
      userTimezone={
        typeof ctx.user.user_metadata?.timezone === "string"
          ? ctx.user.user_metadata.timezone
          : null
      }
      openOwedCount={openCount}
      rewards={rewards}
    >
      <AllRulesClient
        key={stateKey}
        initialToday={ctx.today}
        initialRules={rules}
        initialRuleVersions={ruleVersions}
        initialPenaltyKeptCounts={penaltyKeptCounts}
        initialOwedRules={owedRules}
        initialRewards={rewards}
      />
    </NotebookShell>
  );
}

export default function RulesPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <RulesContent />
    </Suspense>
  );
}
