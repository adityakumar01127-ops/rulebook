import { AlertCircle } from "lucide-react";

export function SetupNotice({ missingGemini = false }: { missingGemini?: boolean }) {
  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="notebook-paper w-full max-w-lg rounded-2xl border border-[var(--border-ink)] shadow-lg overflow-hidden">
        <div className="notebook-margin-line" aria-hidden="true" />
        <div className="relative z-10 pl-12 pr-5 sm:pl-16 sm:pr-8 py-8 space-y-4">
          <div className="flex items-center gap-2.5 text-[var(--missed)]">
            <AlertCircle className="h-6 w-6 shrink-0" />
            <h1 className="font-hand text-3xl font-bold leading-none">
              Rule Book Setup Needed
            </h1>
          </div>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
            {missingGemini
              ? "Add GEMINI_API_KEY to .env.local to chat with Curl."
              : "Add your Supabase project details to .env.local and run supabase/schema.sql in your Supabase SQL Editor."}
          </p>
          <div className="rounded-xl bg-[var(--paper-elevated)] border border-[var(--border-ink)] p-4 text-xs font-mono space-y-1.5 text-[var(--ink)]">
            <p>NEXT_PUBLIC_SUPABASE_URL=...</p>
            <p>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=...</p>
            <p>SUPABASE_SECRET_KEY=...</p>
            <p>GEMINI_API_KEY=...</p>
            <p>GEMINI_MODEL=gemini-4-hydrogen</p>
          </div>
          <p className="text-xs text-[var(--ink-faint)]">
            Restart the Next.js server after updating <code>.env.local</code>.
          </p>
        </div>
      </div>
    </div>
  );
}
