import { createClient } from "@supabase/supabase-js";
import ws from "ws";
import { getSupabaseSecretConfig } from "@/lib/env";

/**
 * Trusted server-only Supabase client using SUPABASE_SECRET_KEY.
 * Must ONLY be called after authenticating the user via supabase.auth.getUser()
 * and must always pass verified user.id explicitly to RPCs/queries.
 */
export function createAdminClient() {
  const { url, secretKey } = getSupabaseSecretConfig();
  return createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    realtime: {
      transport:
        typeof globalThis.WebSocket !== "undefined"
          ? globalThis.WebSocket
          : (ws as unknown as typeof globalThis.WebSocket),
    },
  });
}
