"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Award,
  Bell,
  BookOpen,
  CalendarDays,
  CheckSquare,
  LogOut,
  MessageCircleHeart,
  Moon,
  Sun,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getBrowserTimeZone } from "@/lib/date";
import { useTheme } from "@/components/ThemeProvider";
import { STICKERS } from "@/lib/rewards";
import type { UserRewards } from "@/types/database";

interface NotebookShellProps {
  children: ReactNode;
  userEmail?: string;
  userTimezone?: string | null;
  openOwedCount?: number;
  rewards?: UserRewards | null;
}

const NAV_ITEMS = [
  { href: "/", label: "Today", icon: CheckSquare },
  { href: "/rules", label: "All Rules", icon: BookOpen },
  { href: "/history", label: "History", icon: CalendarDays },
  { href: "/curl", label: "Curl", icon: MessageCircleHeart },
] as const;

export function NotebookShell({
  children,
  userEmail,
  userTimezone,
  openOwedCount = 0,
  rewards = null,
}: NotebookShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [signingOut, setSigningOut] = useState(false);

  const activeSticker = rewards?.selected_sticker
    ? STICKERS.find((s) => s.id === rewards.selected_sticker)
    : null;

  useEffect(() => {
    const root = document.documentElement;
    if (rewards?.selected_pen_color) {
      root.dataset.pen = rewards.selected_pen_color;
    } else {
      delete root.dataset.pen;
    }
    if (rewards?.selected_paper_style) {
      root.dataset.paper = rewards.selected_paper_style;
    } else {
      delete root.dataset.paper;
    }
  }, [rewards?.selected_pen_color, rewards?.selected_paper_style]);

  useEffect(() => {
    const tz = getBrowserTimeZone();
    const encoded = encodeURIComponent(tz);
    const hasMatchingCookie = document.cookie
      .split("; ")
      .some((row) => row === `rb_tz=${encoded}`);

    if (!hasMatchingCookie) {
      document.cookie = `rb_tz=${encoded}; path=/; max-age=31536000; samesite=lax`;
    }

    if (userEmail && userTimezone !== tz) {
      const supabase = createClient();
      supabase.auth
        .updateUser({ data: { timezone: tz } })
        .then(({ error }) => {
          if (!error && !hasMatchingCookie) {
            router.refresh();
          }
        })
        .catch(() => {
          // Non-fatal metadata sync
        });
    }
  }, [userEmail, userTimezone, router]);

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      "serviceWorker" in navigator
    ) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .catch(() => {
          // Service worker registration may fail on unsupported contexts
        });
    }
  }, []);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      const supabase = createClient();
      await supabase.auth.signOut();
      router.push("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="min-h-screen sm:py-4 sm:px-4 flex flex-col items-center">
      <div className="notebook-paper w-full max-w-lg flex-1 flex flex-col sm:rounded-2xl border-x sm:border border-[var(--border-ink)] shadow-xl overflow-hidden">
        <div className="notebook-margin-line" aria-hidden="true" />

        {/* Notebook Header */}
        <header className="relative z-10 flex items-center justify-between gap-2 pl-11 pr-3 sm:pl-16 sm:pr-5 pt-3 pb-2.5 border-b border-[var(--rule-line)] bg-[var(--paper-bg)]/90 backdrop-blur-xs">
          <Link
            href="/"
            prefetch={false}
            className="ink-focus rounded-lg px-1.5 py-1 flex items-center gap-2"
          >
            <span className="font-hand text-3xl sm:text-4xl font-bold tracking-tight text-[var(--ink)] leading-none">
              Rule Book
            </span>
            {activeSticker && (
              <span
                title={activeSticker.label}
                aria-label={`Pinned sticker: ${activeSticker.label}`}
                className="text-xl leading-none"
              >
                {activeSticker.emoji}
              </span>
            )}
          </Link>

          <div className="flex items-center gap-1.5">
            {userEmail && (
              <Link
                href="/reminders"
                prefetch={false}
                aria-label="Reminders"
                title="Reminders"
                className={`ink-focus min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-ink)] transition-colors ${
                  pathname.startsWith("/reminders")
                    ? "bg-[var(--accent-blue-soft)] text-[var(--accent-blue)]"
                    : "bg-[var(--paper-elevated)] text-[var(--ink)] hover:bg-[var(--accent-blue-soft)]"
                }`}
              >
                <Bell className="h-5 w-5" aria-hidden="true" />
              </Link>
            )}
            <Link
              href="/rewards"
              prefetch={false}
              aria-label={`Rewards and relief tokens (${
                rewards?.relief_tokens ?? 0
              } of 3 tokens)`}
              className={`ink-focus min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-ink)] px-2.5 text-xs font-semibold transition-colors ${
                pathname.startsWith("/rewards")
                  ? "bg-[var(--accent-blue-soft)] text-[var(--accent-blue)]"
                  : "bg-[var(--paper-elevated)] text-[var(--ink)] hover:bg-[var(--accent-blue-soft)]"
              }`}
            >
              <Award className="h-4 w-4 text-[var(--kept)]" aria-hidden="true" />
              <span>{rewards?.relief_tokens ?? 0}/3</span>
            </Link>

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
            {userEmail && (
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                aria-label="Sign out"
                title="Sign out"
                className="ink-focus min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] text-[var(--ink)] hover:bg-[var(--missed-soft)] hover:text-[var(--missed)] transition-colors disabled:opacity-50 cursor-pointer"
              >
                <LogOut className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </div>
        </header>

        {/* Notebook Page Body */}
        <main className="relative z-10 flex-1 pl-11 pr-3.5 sm:pl-16 sm:pr-6 pt-5 pb-28">
          {children}
        </main>

        {/* Bottom Tab Bar (Mobile-first large tap targets) */}
        <nav
          aria-label="Main navigation"
          className="fixed bottom-0 inset-x-0 z-30 flex justify-center pointer-events-none"
        >
          <div className="pointer-events-auto w-full max-w-lg border-t sm:border-x border-[var(--border-ink)] bg-[var(--paper-elevated)]/95 backdrop-blur-md px-2 py-1.5 shadow-[0_-6px_24px_rgba(0,0,0,0.08)]">
            <ul className="grid grid-cols-4 gap-1">
              {NAV_ITEMS.map((item) => {
                const isActive =
                  item.href === "/"
                    ? pathname === "/"
                    : pathname.startsWith(item.href);
                const Icon = item.icon;
                const showBadge = item.href === "/rules" && openOwedCount > 0;

                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      prefetch={false}
                      aria-current={isActive ? "page" : undefined}
                      className={`ink-focus relative min-h-[52px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1.5 text-xs font-semibold transition-colors ${
                        isActive
                          ? "bg-[var(--accent-blue-soft)] text-[var(--accent-blue)]"
                          : "text-[var(--ink-muted)] hover:bg-[var(--paper-inset)] hover:text-[var(--ink)]"
                      }`}
                    >
                      <span className="relative">
                        <Icon className="h-5 w-5" aria-hidden="true" />
                        {showBadge && (
                          <span
                            aria-label={`${openOwedCount} owed rule${
                              openOwedCount === 1 ? "" : "s"
                            }`}
                            className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--missed)] text-white text-[10px] font-bold inline-flex items-center justify-center"
                          >
                            {openOwedCount}
                          </span>
                        )}
                      </span>
                      <span>{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </nav>
      </div>
    </div>
  );
}
