"use client";

import { useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, ShieldAlert, X } from "lucide-react";
import { getBrowserTimeZone } from "@/lib/date";
import type { Difficulty, ResolvedRule } from "@/types/database";

type LifecycleMode = "edit" | "retire" | "restore";

interface RuleLifecycleModalProps {
  resolved: ResolvedRule;
  mode: LifecycleMode;
  onClose: () => void;
  onUpdated: (notice: string) => void;
}

export function RuleLifecycleModal({
  resolved,
  mode,
  onClose,
  onUpdated,
}: RuleLifecycleModalProps) {
  const { rule, todayTitle, todayDifficulty, pendingTomorrow } = resolved;
  const isPenaltyRetire = rule.rule_type === "penalty" && mode === "retire";

  const [title, setTitle] = useState(pendingTomorrow?.title ?? todayTitle);
  const [difficulty, setDifficulty] = useState<Difficulty>(
    pendingTomorrow?.difficulty ?? todayDifficulty
  );
  const [reason, setReason] = useState("");
  const [harmfulToHealth, setHarmfulToHealth] = useState(isPenaltyRetire);
  const [confirmSafetyRestore, setConfirmSafetyRestore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMsg(null);

    const timezone = getBrowserTimeZone();
    let action: string = mode;

    if (mode === "edit") {
      if (harmfulToHealth) {
        action = "harmful_stop";
      } else if (!title.trim()) {
        setErrorMsg("Rule title cannot be empty.");
        return;
      }
    } else if (mode === "retire") {
      if (harmfulToHealth) {
        action = "harmful_stop";
      } else if (reason.trim().length < 2) {
        setErrorMsg("Please share a short reason for retiring this rule.");
        return;
      }
    } else if (mode === "restore") {
      if (rule.stopped_for_safety && !confirmSafetyRestore) {
        setErrorMsg(
          "Please confirm that this rule is now safe for your health before restoring."
        );
        return;
      }
    }

    setBusy(true);
    try {
      const res = await fetch("/api/rules/lifecycle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleId: rule.id,
          action,
          title: mode === "edit" && !harmfulToHealth ? title.trim() : null,
          difficulty:
            mode === "edit" && !harmfulToHealth ? difficulty : null,
          reason: reason.trim() || null,
          timezone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not update rule.");
        return;
      }

      if (action === "harmful_stop") {
        const count = Number(data.dismissed_owed_count ?? 0);
        onUpdated(
          `Stopped "${todayTitle}" immediately for safety${
            count > 0
              ? ` and dismissed ${count} open owed rule${count === 1 ? "" : "s"}`
              : ""
          }.`
        );
      } else if (action === "restore") {
        onUpdated(`Restored "${todayTitle}" effective today.`);
      } else if (action === "retire") {
        onUpdated(
          `Scheduled retirement for "${todayTitle}" starting tomorrow. Today's check-in still counts.`
        );
      } else {
        onUpdated(
          `Saved edit for "${title.trim()}" starting tomorrow. Today's check-in still uses today's wording.`
        );
      }
      onClose();
    } catch {
      setErrorMsg("Network error while updating rule.");
    } finally {
      setBusy(false);
    }
  }

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="lifecycle-modal-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
    >
      <div className="w-full max-w-lg rounded-t-2xl sm:rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2
              id="lifecycle-modal-title"
              className="font-hand text-3xl font-bold text-[var(--ink)] leading-none"
            >
              {mode === "edit"
                ? "Edit Rule"
                : mode === "retire"
                ? "Retire Rule"
                : "Restore Rule"}
            </h2>
            <p className="text-xs text-[var(--ink-muted)] mt-1">
              {mode === "restore"
                ? "Restored rules become active today."
                : isPenaltyRetire
                ? "Penalty rules complete after 5 kept days and can't be retired to escape them—only stopped for health or safety."
                : "Normal changes apply from tomorrow; today's check-in and existing owed rules stay as they are."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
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

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "edit" && !harmfulToHealth && (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="edit-rule-title"
                  className="block text-sm font-semibold text-[var(--ink)]"
                >
                  New wording (starts tomorrow)
                </label>
                <input
                  id="edit-rule-title"
                  type="text"
                  maxLength={200}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="ink-focus w-full min-h-[48px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3.5 text-base text-[var(--ink)]"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-sm font-semibold text-[var(--ink)]">
                  Difficulty (starts tomorrow)
                </span>
                <div className="grid grid-cols-5 gap-1.5">
                  {([1, 2, 3, 4, 5] as Difficulty[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDifficulty(d)}
                      aria-pressed={difficulty === d}
                      className={`ink-focus min-h-[44px] rounded-xl border text-sm font-bold cursor-pointer ${
                        difficulty === d
                          ? "border-[var(--accent-blue)] bg-[var(--accent-blue)] text-white"
                          : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)]"
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {mode === "retire" && (
            <div className="space-y-1.5">
              <label
                htmlFor="retire-reason"
                className="block text-sm font-semibold text-[var(--ink)]"
              >
                {isPenaltyRetire
                  ? "Why does this penalty rule harm your health or safety?"
                  : "Short reason for retiring (no Curl approval needed)"}
              </label>
              <input
                id="retire-reason"
                type="text"
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  isPenaltyRetire
                    ? "e.g. Causing pain or hurting my sleep"
                    : "e.g. Season changed, or shifting focus"
                }
                className="ink-focus w-full min-h-[48px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3.5 text-sm text-[var(--ink)]"
              />
            </div>
          )}

          {(mode === "edit" || mode === "retire") && (
            <label className="flex items-start gap-2.5 rounded-xl border border-[var(--missed)]/35 bg-[var(--missed-soft)]/60 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={harmfulToHealth}
                disabled={isPenaltyRetire}
                onChange={(e) => setHarmfulToHealth(e.target.checked)}
                className="mt-1 h-4 w-4 accent-[var(--missed)]"
              />
              <span className="text-xs text-[var(--ink)] leading-relaxed">
                <strong className="text-[var(--missed)]">
                  This rule harms my health or safety
                </strong>{" "}
                — stop it immediately today and dismiss any open owed rules from
                it.
              </span>
            </label>
          )}

          {mode === "restore" && (
            <div className="space-y-3">
              <p className="text-sm text-[var(--ink)]">
                Restore <strong>&ldquo;{todayTitle}&rdquo;</strong> to active
                rules starting today?
              </p>
              {rule.stopped_for_safety && (
                <div className="rounded-xl border border-[var(--missed)]/40 bg-[var(--missed-soft)] p-3.5 space-y-2.5">
                  <div className="flex items-start gap-2 text-sm text-[var(--missed)] font-semibold">
                    <ShieldAlert
                      className="h-5 w-5 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>
                      This rule was previously stopped for health or safety.
                    </span>
                  </div>
                  {rule.retire_reason && (
                    <p className="text-xs text-[var(--ink-muted)]">
                      Reason noted: &ldquo;{rule.retire_reason}&rdquo;
                    </p>
                  )}
                  <label className="flex items-start gap-2 text-xs text-[var(--ink)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmSafetyRestore}
                      onChange={(e) =>
                        setConfirmSafetyRestore(e.target.checked)
                      }
                      className="mt-0.5 h-4 w-4 accent-[var(--accent-blue)]"
                    />
                    <span>
                      I confirm this rule is now safe and gentle for my health.
                    </span>
                  </label>
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="submit"
              disabled={busy}
              className={`ink-focus min-h-[48px] flex-1 rounded-xl px-4 text-sm font-semibold text-white cursor-pointer disabled:opacity-50 ${
                harmfulToHealth
                  ? "bg-[var(--missed-solid)]"
                  : "bg-[var(--accent-blue)]"
              }`}
            >
              {busy
                ? "Saving..."
                : harmfulToHealth
                ? "Stop immediately & clear owed rules"
                : mode === "edit"
                ? "Schedule edit for tomorrow"
                : mode === "retire"
                ? "Retire starting tomorrow"
                : "Confirm restore"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="ink-focus min-h-[48px] rounded-xl border border-[var(--border-ink)] px-4 text-sm font-semibold text-[var(--ink)] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(modalContent, document.body);
}
