"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Lock, Mail, Moon, Sun } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getBrowserTimeZone } from "@/lib/date";
import { useTheme } from "@/components/ThemeProvider";
import { CoreRulesCard } from "@/components/CoreRulesCard";

export default function LoginPage() {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMsg("Please enter both your email and password.");
      return;
    }
    if (password.length < 6) {
      setErrorMsg("Password must be at least 6 characters.");
      return;
    }

    setLoading(true);
    try {
      const supabase = createClient();
      const timezone = getBrowserTimeZone();
      document.cookie = `rb_tz=${encodeURIComponent(
        timezone
      )}; path=/; max-age=31536000; samesite=lax`;

      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            data: { timezone },
          },
        });
        if (error) {
          setErrorMsg(error.message);
          return;
        }
        if (data.session) {
          router.push("/");
          router.refresh();
          return;
        }
        setInfoMsg(
          "Account created. Check your email for the confirmation link, then sign in."
        );
        setMode("signin");
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (error) {
          setErrorMsg(error.message);
          return;
        }
        if (data.user && data.user.user_metadata?.timezone !== timezone) {
          await supabase.auth.updateUser({ data: { timezone } });
        }
        router.push("/");
        router.refresh();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Unable to connect. Check your Supabase configuration in .env.local."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen sm:py-6 sm:px-4 flex flex-col items-center justify-center">
      <div className="notebook-paper w-full max-w-lg min-h-screen sm:min-h-0 sm:rounded-2xl border-x sm:border border-[var(--border-ink)] shadow-xl overflow-hidden">
        <div className="notebook-margin-line" aria-hidden="true" />

        <div className="relative z-10 pl-11 pr-4 sm:pl-16 sm:pr-7 py-6 space-y-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="font-hand text-5xl font-bold text-[var(--ink)] leading-none">
                Rule Book
              </h1>
              <p className="mt-1.5 text-sm text-[var(--ink-muted)]">
                A quiet notebook for honest daily rules.
              </p>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === "dark" ? "Switch to light paper" : "Switch to dark paper"
              }
              className="ink-focus min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] text-[var(--ink)] hover:bg-[var(--accent-blue-soft)] transition-colors cursor-pointer"
            >
              {theme === "dark" ? (
                <Sun className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Moon className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>

          <CoreRulesCard />

          <section
            aria-label={mode === "signin" ? "Log in" : "Create account"}
            className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-5 shadow-xs space-y-4"
          >
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--paper-inset)] p-1 border border-[var(--border-ink)]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signin"}
                onClick={() => {
                  setMode("signin");
                  setErrorMsg(null);
                }}
                className={`ink-focus min-h-[44px] rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                  mode === "signin"
                    ? "bg-[var(--paper-elevated)] text-[var(--ink)] shadow-xs"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                Log in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signup"}
                onClick={() => {
                  setMode("signup");
                  setErrorMsg(null);
                }}
                className={`ink-focus min-h-[44px] rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                  mode === "signup"
                    ? "bg-[var(--paper-elevated)] text-[var(--ink)] shadow-xs"
                    : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                Sign up
              </button>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-[var(--missed)]/40 bg-[var(--missed-soft)] px-3.5 py-3 text-sm text-[var(--missed)]"
              >
                <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            {infoMsg && (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-xl border border-[var(--kept)]/40 bg-[var(--kept-soft)] px-3.5 py-3 text-sm text-[var(--kept)]"
              >
                <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{infoMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-email"
                  className="block text-sm font-semibold text-[var(--ink)]"
                >
                  Email
                </label>
                <div className="relative">
                  <Mail
                    className="h-4 w-4 text-[var(--ink-faint)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="ink-focus w-full min-h-[48px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] pl-10 pr-3.5 text-base text-[var(--ink)] placeholder:text-[var(--ink-faint)]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="auth-password"
                  className="block text-sm font-semibold text-[var(--ink)]"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock
                    className="h-4 w-4 text-[var(--ink-faint)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-password"
                    type="password"
                    autoComplete={
                      mode === "signup" ? "new-password" : "current-password"
                    }
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="ink-focus w-full min-h-[48px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] pl-10 pr-3.5 text-base text-[var(--ink)] placeholder:text-[var(--ink-faint)]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="ink-focus w-full min-h-[50px] rounded-xl bg-[var(--accent-blue)] text-white font-semibold text-base shadow-xs hover:opacity-95 transition-opacity disabled:opacity-50 cursor-pointer"
              >
                {loading
                  ? mode === "signup"
                    ? "Opening your notebook..."
                    : "Signing in..."
                  : mode === "signup"
                  ? "Create my Rule Book"
                  : "Open my Rule Book"}
              </button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
