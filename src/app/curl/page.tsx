import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedContext } from "@/lib/server-context";
import { isSupabaseSecretConfigured } from "@/lib/env";
import { getDefaultRewards } from "@/lib/rewards";
import { SetupNotice } from "@/components/SetupNotice";
import { NotebookShell } from "@/components/NotebookShell";
import { CurlChatClient } from "@/components/CurlChatClient";
import { PageLoading } from "@/components/PageLoading";
import type { ChatMessage, UserRewards } from "@/types/database";

async function CurlContent({
  searchParams,
}: {
  searchParams: Promise<{ prompt?: string }>;
}) {
  const ctx = await getAuthenticatedContext();
  if (!ctx.configured || !isSupabaseSecretConfigured()) {
    return <SetupNotice />;
  }

  const params = await searchParams;
  const supabase = await createClient();
  const admin = createAdminClient();

  const [messagesRes, owedRes, rewardsRes] = await Promise.all([
    supabase
      .from("chat_messages")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(40),
    supabase.from("owed_rules").select("id").eq("status", "open"),
    admin.rpc("sync_user_rewards", { p_user_id: ctx.user.id }),
  ]);

  const messages = ((messagesRes.data ?? []) as ChatMessage[]).sort((a, b) => {
    const tDiff =
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    if (tDiff !== 0) return tDiff;
    if (a.role === b.role) return 0;
    return a.role === "user" ? -1 : 1;
  });
  const openOwedCount = owedRes.data?.length ?? 0;
  const rewards =
    (rewardsRes.data as UserRewards | null) ?? getDefaultRewards(ctx.user.id);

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
      <CurlChatClient
        initialMessages={messages}
        initialPrompt={typeof params.prompt === "string" ? params.prompt : ""}
      />
    </NotebookShell>
  );
}

export default function CurlPage({
  searchParams,
}: {
  searchParams: Promise<{ prompt?: string }>;
}) {
  return (
    <Suspense fallback={<PageLoading />}>
      <CurlContent searchParams={searchParams} />
    </Suspense>
  );
}
