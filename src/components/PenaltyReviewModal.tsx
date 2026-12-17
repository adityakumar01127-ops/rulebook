"use client";

import { useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, CalendarClock, Minimize2, X } from "lucide-react";
import { getBrowserTimeZone } from "@/lib/date";
import type { Difficulty } from "@/types/database";

interface PenaltyReviewModalProps {
  ruleId: string;
  currentTitle: string;
  currentDifficulty: Difficulty;
  keptCount: number;
  targetDays: number;
  onClose: () => void;
  onCompleted: (notice: string) => void;
}

export function PenaltyReviewModal({
  ruleId,
  currentTitle,
  currentDifficulty,
  keptCount,
  targetDays,
  onClose,
  onCompleted,
}: PenaltyReviewModalProps) {
  const [mode, setMode] = useState<"choose" | "shrink">("choose");
  const [newTitle, setNewTitle] = useState(currentTitle);
  const [newDifficulty, setNewDifficulty] = useState<Difficulty>(
    (currentDifficulty > 1 ? currentDifficulty - 1 : 1) as Difficulty
  );
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleContinue() {
    setErrorMsg(null);
    setBusy(true);
    try {
      const res = await fetch("/api/rules/penalty-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleId,
          action: "continue",
          timezone: getBrowserTimeZone(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not extend penalty rule.");
        return;
      }
      onCompleted(
        `Extended "${currentTitle}" for 7 more days (${keptCount}/${targetDays} kept so far).`
      );
      onClose();
    } catch {
      setErrorMsg("Network error while extending penalty rule.");
    } finally {
      setBusy(false);
    }
  }

  async function handleShrink(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMsg(null);
    const trimmed = newTitle.trim();
    if (!trimmed) {
      setErrorMsg("Write a smaller, gentler version of this penalty rule.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/rules/penalty-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleId,
          action: "shrink",
          newTitle: trimmed,
          newDifficulty,
          timezone: getBrowserTimeZone(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not shrink penalty rule.");
        return;
      }
      onCompleted(
        `Shrunk penalty rule to "${trimmed}" (${keptCount}/${targetDays} progress kept) with 7 more days.`
      );
      onClose();
    } catch {
      setErrorMsg("Network error while shrinking penalty rule.");
    } finally {
      setBusy(false);
    }
  }

  const allowedDifficulties = ([1, 2, 3, 4, 5] as Difficulty[]).filter(
    (d) => d <= currentDifficulty
  );

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="penalty-review-heading"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
    >
      <div className="w-full max-w-lg rounded-t-2xl sm:rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--mixed)]">
              7-Day Penalty Check-In ({keptCount}/{targetDays} kept)
            </p>
            <h2
              id="penalty-review-heading"
              className="font-hand text-3xl font-bold text-[var(--ink)] leading-none mt-0.5"
            >
              Continue or shrink?
            </h2>
            <p className="text-sm text-[var(--ink-muted)] mt-1">
              {currentTitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close penalty review dialog"
            className="ink-focus min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-[var(--paper-inset)] cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-[var(--missed)]/40 bg-[var(--missed-soft)] px-3 py-2.5 text-sm text-[var(--missed)]"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {mode === "choose" ? (
          <div className="space-y-3">
            <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
              This penalty rule hasn&apos;t reached {targetDays} kept days yet.
              It won&apos;t disappear on its own—you can keep going for 7 more
              days, or shrink it so it&apos;s easier to finish.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={handleContinue}
                className="ink-focus min-h-[52px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent-blue)] px-4 text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                <CalendarClock className="h-4 w-4" aria-hidden="true" />
                <span>
                  {busy ? "Updating..." : "Continue 7 more days"}
                </span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => setMode("shrink")}
                className="ink-focus min-h-[52px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--mixed)]/50 bg-[var(--mixed-soft)] px-4 text-sm font-semibold text-[var(--mixed)] cursor-pointer disabled:opacity-50"
              >
                <Minimize2 className="h-4 w-4" aria-hidden="true" />
                <span>Shrink it</span>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleShrink} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="shrink-rule-title"
                className="block text-sm font-semibold text-[var(--ink)]"
              >
                Smaller, gentler version (keeps your {keptCount}/{targetDays}{" "}
                progress)
              </label>
              <input
                id="shrink-rule-title"
                type="text"
                maxLength={200}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                className="ink-focus w-full min-h-[48px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3.5 text-base text-[var(--ink)]"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-sm font-semibold text-[var(--ink)]">
                Difficulty (1 to {currentDifficulty})
              </span>
              <div className="flex gap-1.5">
                {allowedDifficulties.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setNewDifficulty(d)}
                    aria-pressed={newDifficulty === d}
                    className={`ink-focus min-h-[44px] flex-1 rounded-xl border text-sm font-bold cursor-pointer ${
                      newDifficulty === d
                        ? "border-[var(--accent-blue)] bg-[var(--accent-blue)] text-white"
                        : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)]"
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy}
                className="ink-focus min-h-[48px] flex-1 rounded-xl bg-[var(--accent-blue)] px-4 text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {busy ? "Saving..." : "Save shrunk rule (+7 days)"}
              </button>
              <button
                type="button"
                onClick={() => setMode("choose")}
                className="ink-focus min-h-[48px] rounded-xl border border-[var(--border-ink)] px-4 text-sm font-semibold text-[var(--ink)] cursor-pointer"
              >
                Back
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(modalContent, document.body);
}
