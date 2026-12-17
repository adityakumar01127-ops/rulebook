import { cookies } from "next/headers";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import { getTodayInTimeZone, isValidTimeZone } from "@/lib/date";
import type { User } from "@supabase/supabase-js";

export interface AuthenticatedContext {
  configured: true;
  user: User;
  timezone: string;
  today: string;
}

export interface UnconfiguredContext {
  configured: false;
}

export async function getAuthenticatedContext(): Promise<
  AuthenticatedContext | UnconfiguredContext
> {
  await io();
  if (!isSupabaseConfigured()) {
    return { configured: false };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const cookieStore = await cookies();
  const cookieTzRaw = cookieStore.get("rb_tz")?.value;
  const cookieTz = cookieTzRaw ? decodeURIComponent(cookieTzRaw) : null;
  const metaTz =
    typeof user.user_metadata?.timezone === "string"
      ? user.user_metadata.timezone
      : null;

  const timezone = isValidTimeZone(cookieTz)
    ? cookieTz
    : isValidTimeZone(metaTz)
    ? metaTz
    : "UTC";

  const today = getTodayInTimeZone(timezone);

  return {
    configured: true,
    user,
    timezone,
    today,
  };
}
