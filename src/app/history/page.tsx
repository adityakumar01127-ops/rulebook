import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedContext } from "@/lib/server-context";
import { isSupabaseSecretConfigured } from "@/lib/env";
import { getDefaultRewards } from "@/lib/rewards";
import { SetupNotice } from "@/components/SetupNotice";
import { NotebookShell } from "@/components/NotebookShell";
import { HistoryClient } from "@/components/HistoryClient";
import { PageLoading } from "@/components/PageLoading";
import type {
  Checkin,
  OwedRule,
  Rule,
  RuleVersion,
  UserRewards,
} from "@/types/database";

async function HistoryContent() {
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

  const [rulesRes, versionsRes, checkinsRes, owedRes] = await Promise.all([
    supabase.from("rules").select("*"),
    supabase
      .from("rule_versions")
      .select("*")
      .order("effective_from", { ascending: false }),
    supabase
      .from("checkins")
      .select("*")
      .order("checkin_date", { ascending: false }),
    supabase.from("owed_rules").select("*"),
  ]);

  const rules = (rulesRes.data ?? []) as Rule[];
  const ruleVersions = (versionsRes.data ?? []) as RuleVersion[];
  const checkins = (checkinsRes.data ?? []) as Checkin[];
  const owedRules = (owedRes.data ?? []) as OwedRule[];
  const openOwedCount = owedRules.filter((o) => o.status === "open").length;
  const rewards =
    (syncedRewards as UserRewards | null) ?? getDefaultRewards(ctx.user.id);

  const stateKey = [
    ctx.today,
    ...rules.map((r) => `${r.id}:${r.status}:${r.updated_at}`),
    ...checkins.map(
      (c) => `${c.id}:${c.status}:${c.skip_verdict ?? ""}:${c.updated_at}`
    ),
    ...owedRules.map((o) => `${o.id}:${o.status}`),
  ].join("|");

  return (
    <NotebookShell
      userEmail={ctx.user.email}
      userTimezone={
        typeof ctx.user.user_metadata?.timezone === "string"
          ? ctx.user.user_metadata.timezone
          : null
      }
      openOwedCount={openOwedCount}
      rewards={rewards}
    >
      <HistoryClient
        key={stateKey}
        today={ctx.today}
        rules={rules}
        ruleVersions={ruleVersions}
        checkins={checkins}
        owedRules={owedRules}
      />
    </NotebookShell>
  );
}

export default function HistoryPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <HistoryContent />
    </Suspense>
  );
}
