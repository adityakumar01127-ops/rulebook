"use client";

import { useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, HeartHandshake, ShieldAlert, X } from "lucide-react";
import { formatReadableDate, getBrowserTimeZone } from "@/lib/date";
import {
  CRISIS_DIRECTORY,
  getCrisisResourcesForCountry,
  INTERNATIONAL_FALLBACK,
  type CountryCrisisResources,
} from "@/lib/crisis-resources";
import type { Checkin, OwedRule, UserRewards } from "@/types/database";

interface SkipReasonModalProps {
  ruleId: string;
  ruleTitle: string;
  checkinDate: string;
  existingCheckin?: Checkin | null;
  isPastSevenDayExpired?: boolean;
  onClose: () => void;
  onResolved: (payload: {
    checkin: Checkin;
    rewards?: UserRewards;
    owedRules?: OwedRule[];
    notice: string;
    crisisResources?: CountryCrisisResources | null;
  }) => void;
}

export function SkipReasonModal({
  ruleId,
  ruleTitle,
  checkinDate,
  existingCheckin = null,
  isPastSevenDayExpired = false,
  onClose,
  onResolved,
}: SkipReasonModalProps) {
  const [reason, setReason] = useState(existingCheckin?.skip_reason ?? "");
  const [overrideNote, setOverrideNote] = useState("");
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [declinedReply, setDeclinedReply] = useState<string | null>(
    existingCheckin?.skip_verdict === "declined"
      ? existingCheckin.skip_reply
      : null
  );
  const [crisisInfo, setCrisisInfo] = useState<CountryCrisisResources | null>(
    null
  );
  const [selectedCountry, setSelectedCountry] = useState<string>("INTL");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const locale =
    typeof navigator !== "undefined" ? navigator.language : "en-US";
  const activeCrisis =
    selectedCountry === "INTL"
      ? crisisInfo || INTERNATIONAL_FALLBACK
      : getCrisisResourcesForCountry(selectedCountry);

  async function handleEvaluate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMsg(null);
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setErrorMsg("Please share a short reason (at least 3 characters).");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/checkins/skip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleId,
          checkinDate,
          mode: "evaluate",
          reason: trimmed,
          timezone: getBrowserTimeZone(),
          locale,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not evaluate skip reason.");
        return;
      }

      if (data.outcome === "danger") {
        const resCountry =
          (data.crisisResources as CountryCrisisResources | null) ??
          INTERNATIONAL_FALLBACK;
        setCrisisInfo(resCountry);
        setSelectedCountry(resCountry.code);
        onResolved({
          checkin: data.checkin as Checkin,
          rewards: data.rewards as UserRewards | undefined,
          owedRules: data.owedRules as OwedRule[] | undefined,
          notice:
            "Your safety comes first. This skip is approved with no penalty.",
          crisisResources: resCountry,
        });
        return;
      }

      if (data.outcome === "approved") {
        const extras: string[] = [];
        if (data.tokenRefunded) extras.push("Your relief token was refunded.");
        if (data.keptReplacementRule) {
          extras.push(
            "Your replacement rule stays active unless you retire it."
          );
        }
        onResolved({
          checkin: data.checkin as Checkin,
          rewards: data.rewards as UserRewards | undefined,
          owedRules: data.owedRules as OwedRule[] | undefined,
          notice: [
            "Skip approved gently.",
            data.reply,
            ...extras,
          ]
            .filter(Boolean)
            .join(" "),
        });
        onClose();
        return;
      }

      if (data.outcome === "pending") {
        onResolved({
          checkin: data.checkin as Checkin,
          rewards: data.rewards as UserRewards | undefined,
          owedRules: data.owedRules as OwedRule[] | undefined,
          notice:
            data.reply ||
            "Curl is unavailable right now. Saved as pending with no penalty.",
        });
        onClose();
        return;
      }

      if (data.outcome === "declined") {
        setDeclinedReply(
          data.reply ||
            "That sounds like it might still be doable, or worth adding a little context."
        );
      }
    } catch {
      setErrorMsg("Network error while checking with Curl.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAcceptMiss() {
    setErrorMsg(null);
    setBusy(true);
    try {
      const res = await fetch("/api/checkins/skip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleId,
          checkinDate,
          mode: "accept_miss",
          reason: reason.trim(),
          timezone: getBrowserTimeZone(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not record miss.");
        return;
      }
      onResolved({
        checkin: data.checkin as Checkin,
        rewards: data.rewards as UserRewards | undefined,
        owedRules: data.owedRules as OwedRule[] | undefined,
        notice: "Miss accepted honestly. One owed rule is ready when you are.",
      });
      onClose();
    } catch {
      setErrorMsg("Network error while accepting miss.");
    } finally {
      setBusy(false);
    }
  }

  async function handleOverrideSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMsg(null);
    if (!overrideNote.toLowerCase().includes("i am being honest")) {
      setErrorMsg('Please include the phrase "I am being honest" in your note.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/checkins/skip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleId,
          checkinDate,
          mode: "override",
          reason: reason.trim(),
          overrideNote: overrideNote.trim(),
          timezone: getBrowserTimeZone(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not save honest override.");
        return;
      }
      const extras: string[] = [];
      if (data.tokenRefunded) extras.push("Your relief token was refunded.");
      if (data.keptReplacementRule) {
        extras.push("Your replacement rule stays active unless you retire it.");
      }
      onResolved({
        checkin: data.checkin as Checkin,
        rewards: data.rewards as UserRewards | undefined,
        owedRules: data.owedRules as OwedRule[] | undefined,
        notice: [
          "Marked skipped with your honest override.",
          ...extras,
        ].join(" "),
      });
      onClose();
    } catch {
      setErrorMsg("Network error while saving override.");
    } finally {
      setBusy(false);
    }
  }

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="skip-modal-heading"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
    >
      <div className="w-full max-w-lg rounded-t-2xl sm:rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-faint)]">
              {formatReadableDate(checkinDate)}
            </p>
            <h2
              id="skip-modal-heading"
              className="font-hand text-3xl font-bold text-[var(--ink)] leading-none mt-0.5"
            >
              Skip with reason
            </h2>
            <p className="text-sm text-[var(--ink-muted)] mt-1">{ruleTitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close skip dialog"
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

        {crisisInfo ? (
          <div className="space-y-4 rounded-2xl border border-[var(--kept)]/40 bg-[var(--kept-soft)]/50 p-4">
            <div className="flex items-start gap-2.5">
              <HeartHandshake
                className="h-6 w-6 text-[var(--kept)] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--ink)]">
                  Skip approved — please take care of yourself
                </p>
                <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
                  You don&apos;t owe any rules right now. If you&apos;re in
                  immediate danger or distress, please connect with real support:
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="crisis-country-select"
                className="block text-xs font-semibold text-[var(--ink)]"
              >
                Support resources for:
              </label>
              <select
                id="crisis-country-select"
                value={selectedCountry}
                onChange={(e) => setSelectedCountry(e.target.value)}
                className="ink-focus w-full min-h-[44px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3 text-sm text-[var(--ink)]"
              >
                <option value="INTL">International / Worldwide</option>
                {Object.values(CRISIS_DIRECTORY).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.countryName}
                  </option>
                ))}
              </select>
            </div>

            <ul className="space-y-2">
              {activeCrisis.lines.map((line) => (
                <li
                  key={line.name}
                  className="rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] p-3 text-sm space-y-0.5"
                >
                  <p className="font-semibold text-[var(--ink)]">{line.name}</p>
                  <p className="font-semibold text-[var(--accent-blue)]">
                    {line.contact}
                  </p>
                  <p className="text-xs text-[var(--ink-muted)]">{line.detail}</p>
                </li>
              ))}
              <li className="rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] p-3 text-xs text-[var(--ink-muted)] flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Local emergency services:{" "}
                  <strong className="text-[var(--ink)]">
                    {activeCrisis.emergencyNumber}
                  </strong>
                  . Global directory:{" "}
                  <span className="underline">findahelpline.com</span>
                </span>
              </li>
            </ul>

            <button
              type="button"
              onClick={onClose}
              className="ink-focus w-full min-h-[48px] rounded-xl bg-[var(--accent-blue)] text-sm font-semibold text-white cursor-pointer"
            >
              Return to notebook
            </button>
          </div>
        ) : isPastSevenDayExpired ? (
          <div className="space-y-4">
            <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
              This pending skip is older than 7 days and wasn&apos;t reviewed by
              Curl in time. Choose honestly how to close it:
            </p>
            {!showOverrideForm ? (
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleAcceptMiss}
                  className="ink-focus min-h-[48px] flex-1 rounded-xl border border-[var(--missed)] bg-[var(--missed-soft)] px-4 text-sm font-semibold text-[var(--missed)] cursor-pointer disabled:opacity-50"
                >
                  Accept the miss
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setShowOverrideForm(true)}
                  className="ink-focus min-h-[48px] flex-1 rounded-xl bg-[var(--accent-blue)] px-4 text-sm font-semibold text-white cursor-pointer disabled:opacity-50"
                >
                  Override honestly
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <form onSubmit={handleEvaluate} className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="skip-reason-input"
                className="block text-sm font-semibold text-[var(--ink)]"
              >
                Why do you need to skip this?
              </label>
              <p className="text-xs text-[var(--ink-muted)]">
                No proof or private details needed. Unavoidable illness,
                emergencies, and crises are always approved.
              </p>
              <textarea
                id="skip-reason-input"
                rows={3}
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Came down with a fever, or helping family with an urgent errand"
                className="ink-focus w-full rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] p-3 text-base text-[var(--ink)] placeholder:text-[var(--ink-faint)] resize-none"
              />
              <p className="text-xs text-[var(--ink-faint)] text-right">
                {reason.length}/300
              </p>
            </div>

            {declinedReply && (
              <div className="rounded-xl border border-[var(--mixed)]/40 bg-[var(--mixed-soft)] p-3.5 space-y-2.5">
                <p className="font-hand text-xl font-bold text-[var(--ink)] leading-none">
                  Curl&apos;s note
                </p>
                <p className="text-sm text-[var(--ink)] leading-relaxed">
                  {declinedReply}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={busy}
                    className="ink-focus min-h-[44px] rounded-xl bg-[var(--accent-blue)] px-3.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    {busy ? "Checking..." : "Re-check with detail"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleAcceptMiss}
                    className="ink-focus min-h-[44px] rounded-xl border border-[var(--missed)]/50 bg-[var(--paper-bg)] px-3.5 text-xs font-semibold text-[var(--missed)] cursor-pointer disabled:opacity-50"
                  >
                    Accept the miss
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setShowOverrideForm((v) => !v)}
                    className="ink-focus min-h-[44px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3.5 text-xs font-semibold text-[var(--ink)] cursor-pointer disabled:opacity-50"
                  >
                    Override honestly
                  </button>
                </div>
              </div>
            )}

            {!declinedReply && (
              <button
                type="submit"
                disabled={busy || !reason.trim()}
                className="ink-focus w-full min-h-[48px] rounded-xl bg-[var(--accent-blue)] text-sm font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                {busy ? "Asking Curl..." : "Ask Curl to review skip"}
              </button>
            )}
          </form>
        )}

        {showOverrideForm && !crisisInfo && (
          <form
            onSubmit={handleOverrideSubmit}
            className="rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] p-3.5 space-y-2.5"
          >
            <label
              htmlFor="override-note-input"
              className="block text-xs font-semibold text-[var(--ink)]"
            >
              Written override — include &ldquo;I am being honest&rdquo; (marked
              in History)
            </label>
            <textarea
              id="override-note-input"
              rows={2}
              maxLength={500}
              value={overrideNote}
              onChange={(e) => setOverrideNote(e.target.value)}
              placeholder='I am being honest: ...'
              className="ink-focus w-full rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-2.5 text-sm text-[var(--ink)] resize-none"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy}
                className="ink-focus min-h-[44px] rounded-xl bg-[var(--accent-blue)] px-4 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {busy ? "Saving..." : "Confirm honest override"}
              </button>
              <button
                type="button"
                onClick={() => setShowOverrideForm(false)}
                className="ink-focus min-h-[44px] rounded-xl border border-[var(--border-ink)] px-3.5 text-xs font-semibold text-[var(--ink-muted)] cursor-pointer"
              >
                Cancel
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
