import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedContext } from "@/lib/server-context";
import { isSupabaseSecretConfigured } from "@/lib/env";
import { getDefaultRewards } from "@/lib/rewards";
import { SetupNotice } from "@/components/SetupNotice";
import { NotebookShell } from "@/components/NotebookShell";
import { RewardsClient } from "@/components/RewardsClient";
import { PageLoading } from "@/components/PageLoading";
import type { UserRewards } from "@/types/database";

async function RewardsContent() {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !isSupabaseSecretConfigured()) {
    return <SetupNotice />;
  }

  const supabase = await createClient();
  const admin = createAdminClient();
  const { data: syncedRewards } = await admin.rpc("sync_user_rewards", {
    p_user_id: ctx.user.id,
  });

  const [keptRes, owedRes] = await Promise.all([
    supabase
      .from("checkins")
      .select("id", { count: "exact", head: true })
      .eq("status", "done"),
    supabase.from("owed_rules").select("id").eq("status", "open"),
  ]);

  const rewards =
    (syncedRewards as UserRewards | null) ?? getDefaultRewards(ctx.user.id);
  const totalKeptCount = keptRes.count ?? 0;
  const openOwedCount = owedRes.data?.length ?? 0;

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
      <RewardsClient
        key={`${rewards.max_kept_ever}:${rewards.relief_tokens}:${rewards.selected_pen_color}:${rewards.selected_paper_style}:${rewards.selected_sticker ?? ""}`}
        initialRewards={rewards}
        totalKeptCount={totalKeptCount}
      />
    </NotebookShell>
  );
}

export default function RewardsPage() {
  return (
    <Suspense fallback={<PageLoading />}>
      <RewardsContent />
    </Suspense>
  );
}
