import { connection, NextResponse } from "next/server";
import {
  getCronSecret,
  isSupabaseConfigured,
  isSupabaseSecretConfigured,
  isWebPushConfigured,
} from "@/lib/env";

export async function GET() {
  await connection();
  const supabase = isSupabaseConfigured();
  const supabaseServer = isSupabaseSecretConfigured();
  const gemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const webPush = isWebPushConfigured();
  const cron = Boolean(getCronSecret());

  const coreReady = supabase && supabaseServer && gemini;

  return NextResponse.json(
    {
      ok: coreReady,
      checks: {
        supabase,
        supabaseServer,
        gemini,
        webPush,
        cron,
      },
    },
    { status: coreReady ? 200 : 503 }
  );
}
