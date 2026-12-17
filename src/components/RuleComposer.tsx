"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { AlertCircle, Lock, Plus, Sparkles, X } from "lucide-react";
import { getBrowserTimeZone } from "@/lib/date";
import { revalidateNotebookPages } from "@/app/actions";
import type { Difficulty, OwedRule, Rule } from "@/types/database";

const DIFFICULTY_OPTIONS: { value: Difficulty; label: string }[] = [
  { value: 1, label: "1 · Very light" },
  { value: 2, label: "2 · Light" },
  { value: 3, label: "3 · Steady" },
  { value: 4, label: "4 · Challenging" },
  { value: 5, label: "5 · Heavy" },
];

interface RuleComposerProps {
  owedRule?: OwedRule | null;
  sourceRuleTitle?: string;
  onRuleCreated: (rule: Rule, fulfilledOwedRuleId?: string) => void;
  onCancel?: () => void;
}

export function RuleComposer({
  owedRule = null,
  sourceRuleTitle,
  onRuleCreated,
  onCancel,
}: RuleComposerProps) {
  const lockedDifficulty = owedRule?.difficulty ?? null;
  const [title, setTitle] = useState("");
  const [difficulty, setDifficulty] = useState<Difficulty>(
    lockedDifficulty ?? 2
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveDifficulty: Difficulty = lockedDifficulty ?? difficulty;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const trimmed = title.trim();
    if (!trimmed) {
      setError("Write a short, concrete rule you can actually finish.");
      return;
    }
    if (trimmed.length > 200) {
      setError("Keep your rule under 200 characters.");
      return;
    }

    setSaving(true);
    try {
      const timezone = getBrowserTimeZone();
      if (owedRule) {
        const res = await fetch("/api/owed-rules/fulfill", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            owedRuleId: owedRule.id,
            title: trimmed,
            timezone,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "Could not create replacement rule.");
          return;
        }
        setTitle("");
        await revalidateNotebookPages();
        onRuleCreated(data.rule as Rule, owedRule.id);
      } else {
        const res = await fetch("/api/rules", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: trimmed,
            difficulty: effectiveDifficulty,
            timezone,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data?.rule) {
          setError(data?.error || "Could not add rule.");
          return;
        }
        setTitle("");
        await revalidateNotebookPages();
        onRuleCreated(data.rule as Rule);
      }
    } catch {
      setError("Network error while saving rule. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-hand text-2xl font-bold text-[var(--ink)] leading-tight">
            {owedRule ? "Add Replacement Rule" : "New Rule"}
          </h3>
          {owedRule && (
            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
              For missing{sourceRuleTitle ? ` “${sourceRuleTitle}”` : " a rule"} —
              the old rule stays in your book.
            </p>
          )}
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close new rule form"
            className="ink-focus min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-[var(--paper-inset)] cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-[var(--missed)]/40 bg-[var(--missed-soft)] px-3 py-2.5 text-sm text-[var(--missed)]"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="space-y-1.5">
        <label
          htmlFor={owedRule ? `rule-title-${owedRule.id}` : "new-rule-title"}
          className="block text-sm font-semibold text-[var(--ink)]"
        >
          What rule can you complete?
        </label>
        <input
          id={owedRule ? `rule-title-${owedRule.id}` : "new-rule-title"}
          type="text"
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Read 5 pages before checking my phone"
          className="ink-focus w-full min-h-[48px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3.5 text-base text-[var(--ink)] placeholder:text-[var(--ink-faint)]"
        />
        <p className="text-xs text-[var(--ink-faint)] text-right">
          {title.length}/200
        </p>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-[var(--ink)]">
            Difficulty (1–5)
          </span>
          {lockedDifficulty !== null && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-blue-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-blue)]">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Locked to {lockedDifficulty}/5
            </span>
          )}
        </div>

        <div
          role="radiogroup"
          aria-label="Rule difficulty from 1 to 5"
          className="grid grid-cols-5 gap-1.5"
        >
          {DIFFICULTY_OPTIONS.map((opt) => {
            const isSelected = effectiveDifficulty === opt.value;
            const isLockedOut =
              lockedDifficulty !== null && opt.value !== lockedDifficulty;

            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={isSelected}
                aria-label={opt.label}
                disabled={isLockedOut}
                onClick={() => {
                  if (lockedDifficulty === null) setDifficulty(opt.value);
                }}
                className={`ink-focus min-h-[46px] rounded-xl border text-sm font-bold transition-colors ${
                  isSelected
                    ? "border-[var(--accent-blue)] bg-[var(--accent-blue)] text-white shadow-xs"
                    : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)] hover:bg-[var(--accent-blue-soft)]"
                } ${
                  isLockedOut
                    ? "opacity-35 cursor-not-allowed hover:bg-[var(--paper-bg)]"
                    : "cursor-pointer"
                }`}
              >
                {opt.value}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-[var(--ink-muted)]">
          {DIFFICULTY_OPTIONS.find((d) => d.value === effectiveDifficulty)?.label}
          {lockedDifficulty !== null
            ? " · Locked to match the missed rule."
            : ""}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Link
          href={
            owedRule
              ? `/curl?prompt=${encodeURIComponent(
                  `Help me pick a fair, kind replacement rule at difficulty ${owedRule.difficulty} for "${
                    sourceRuleTitle || "a missed rule"
                  }".`
                )}`
              : "/curl"
          }
          className="ink-focus min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-[var(--accent-blue)] hover:bg-[var(--accent-blue-soft)] transition-colors"
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          <span>Ask Curl for ideas</span>
        </Link>

        <button
          type="submit"
          disabled={saving}
          className="ink-focus min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent-blue)] px-5 text-sm font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>
            {saving
              ? "Saving..."
              : owedRule
              ? "Add & fulfill owed rule"
              : "Add rule"}
          </span>
        </button>
      </div>
    </form>
  );
}
