"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Award, Check, Lock } from "lucide-react";
import {
  isPaperUnlocked,
  isPenUnlocked,
  isStickerUnlocked,
  PAPER_STYLES,
  PEN_COLORS,
  STICKERS,
} from "@/lib/rewards";
import { revalidateNotebookPages } from "@/app/actions";
import type { UserRewards } from "@/types/database";

interface RewardsClientProps {
  initialRewards: UserRewards;
  totalKeptCount: number;
}

export function RewardsClient({
  initialRewards,
  totalKeptCount,
}: RewardsClientProps) {
  const router = useRouter();
  const [rewards, setRewards] = useState<UserRewards>(initialRewards);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const progressTowardNextToken = totalKeptCount % 7;
  const maxKept = Math.max(rewards.max_kept_ever, totalKeptCount);

  async function savePreferences(
    penColor: string,
    paperStyle: string,
    sticker: string | null
  ) {
    setSaving(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await fetch("/api/rewards/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ penColor, paperStyle, sticker }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not update notebook style.");
        return;
      }
      setRewards(data.rewards as UserRewards);
      setNotice("Notebook style updated.");
      await revalidateNotebookPages();
      router.refresh();
    } catch {
      setErrorMsg("Network error while updating preferences.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-faint)]">
          Steady Progress
        </p>
        <h1 className="font-hand text-4xl font-bold text-[var(--ink)] leading-none mt-0.5">
          Notebook Rewards
        </h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Earned only through honest kept rules—no random prizes, no
          leaderboards, and unlocks are never taken away.
        </p>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-[var(--missed)]/40 bg-[var(--missed-soft)] px-3.5 py-3 text-sm text-[var(--missed)]"
        >
          <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-xl border border-[var(--kept)]/40 bg-[var(--kept-soft)] px-3.5 py-2.5 text-sm text-[var(--kept)]"
        >
          {notice}
        </div>
      )}

      {/* Relief Tokens Card */}
      <section
        aria-labelledby="tokens-heading"
        className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="tokens-heading"
            className="font-hand text-2xl font-bold text-[var(--ink)] leading-none flex items-center gap-2"
          >
            <Award className="h-5 w-5 text-[var(--kept)]" aria-hidden="true" />
            <span>Relief Tokens</span>
          </h2>
          <span className="rounded-full bg-[var(--kept-soft)] px-3 py-1 text-xs font-bold text-[var(--kept)]">
            {rewards.relief_tokens} / 3 saved
          </span>
        </div>

        <p className="text-sm text-[var(--ink-muted)] leading-relaxed">
          Earn <strong>1 relief token</strong> for every{" "}
          <strong>7 kept check-ins</strong> (max 3). Spend a token on Today or
          All Rules to clear one open owed rule. Skipped days neither add to nor
          reset progress.
        </p>

        <div className="space-y-1.5">
          <div className="flex justify-between text-xs font-semibold text-[var(--ink)]">
            <span>Next token progress</span>
            <span>{progressTowardNextToken} / 7 kept</span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-[var(--paper-inset)] overflow-hidden border border-[var(--border-ink)]">
            <div
              className="h-full bg-[var(--kept)] transition-all"
              style={{ width: `${(progressTowardNextToken / 7) * 100}%` }}
            />
          </div>
          <p className="text-xs text-[var(--ink-faint)]">
            Total kept check-ins: {totalKeptCount} (peak record: {maxKept})
          </p>
        </div>
      </section>

      {/* Pen Colors (10 kept) */}
      <section
        aria-labelledby="pen-heading"
        className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="pen-heading"
            className="font-hand text-2xl font-bold text-[var(--ink)] leading-none"
          >
            Pen Colors
          </h2>
          <span className="text-xs font-semibold text-[var(--ink-muted)]">
            {maxKept >= 10 ? "Unlocked" : `${maxKept}/10 kept`}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {PEN_COLORS.map((pen) => {
            const unlocked = isPenUnlocked(pen.id, maxKept);
            const selected = rewards.selected_pen_color === pen.id;
            return (
              <button
                key={pen.id}
                type="button"
                disabled={!unlocked || saving}
                onClick={() =>
                  savePreferences(
                    pen.id,
                    rewards.selected_paper_style,
                    rewards.selected_sticker
                  )
                }
                aria-pressed={selected}
                className={`ink-focus min-h-[48px] flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                  selected
                    ? "border-[var(--accent-blue)] bg-[var(--accent-blue-soft)] text-[var(--ink)]"
                    : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)]"
                } ${
                  !unlocked
                    ? "opacity-50 cursor-not-allowed"
                    : "cursor-pointer hover:bg-[var(--accent-blue-soft)]"
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-4 w-4 rounded-full shrink-0 border border-black/15"
                    style={{ backgroundColor: pen.swatch }}
                    aria-hidden="true"
                  />
                  <span className="leading-tight">{pen.label}</span>
                </span>
                {selected ? (
                  <Check className="h-4 w-4 text-[var(--accent-blue)] shrink-0" />
                ) : !unlocked ? (
                  <Lock className="h-3.5 w-3.5 text-[var(--ink-faint)] shrink-0" />
                ) : null}
              </button>
            );
          })}
        </div>
      </section>

      {/* Paper Styles (30 kept) */}
      <section
        aria-labelledby="paper-heading"
        className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="paper-heading"
            className="font-hand text-2xl font-bold text-[var(--ink)] leading-none"
          >
            Paper Styles
          </h2>
          <span className="text-xs font-semibold text-[var(--ink-muted)]">
            {maxKept >= 30 ? "Unlocked" : `${maxKept}/30 kept`}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {PAPER_STYLES.map((paper) => {
            const unlocked = isPaperUnlocked(paper.id, maxKept);
            const selected = rewards.selected_paper_style === paper.id;
            return (
              <button
                key={paper.id}
                type="button"
                disabled={!unlocked || saving}
                onClick={() =>
                  savePreferences(
                    rewards.selected_pen_color,
                    paper.id,
                    rewards.selected_sticker
                  )
                }
                aria-pressed={selected}
                className={`ink-focus min-h-[54px] flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                  selected
                    ? "border-[var(--accent-blue)] bg-[var(--accent-blue-soft)] text-[var(--ink)]"
                    : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)]"
                } ${
                  !unlocked
                    ? "opacity-50 cursor-not-allowed"
                    : "cursor-pointer hover:bg-[var(--accent-blue-soft)]"
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-5 w-5 rounded-md shrink-0 border border-[var(--border-ink)]"
                    style={{ backgroundColor: paper.swatch }}
                    aria-hidden="true"
                  />
                  <span className="leading-tight">{paper.label}</span>
                </span>
                {selected ? (
                  <Check className="h-4 w-4 text-[var(--accent-blue)] shrink-0" />
                ) : !unlocked ? (
                  <Lock className="h-3.5 w-3.5 text-[var(--ink-faint)] shrink-0" />
                ) : null}
              </button>
            );
          })}
        </div>
      </section>

      {/* Stickers (100 kept) */}
      <section
        aria-labelledby="stickers-heading"
        className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="stickers-heading"
            className="font-hand text-2xl font-bold text-[var(--ink)] leading-none"
          >
            Notebook Stickers
          </h2>
          <span className="text-xs font-semibold text-[var(--ink-muted)]">
            {maxKept >= 100 ? "Unlocked" : `${maxKept}/100 kept`}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() =>
              savePreferences(
                rewards.selected_pen_color,
                rewards.selected_paper_style,
                null
              )
            }
            aria-pressed={!rewards.selected_sticker}
            className={`ink-focus min-h-[44px] rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
              !rewards.selected_sticker
                ? "border-[var(--accent-blue)] bg-[var(--accent-blue-soft)] text-[var(--ink)]"
                : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink-muted)]"
            }`}
          >
            None
          </button>
          {STICKERS.map((sticker) => {
            const unlocked = isStickerUnlocked(sticker.id, maxKept);
            const selected = rewards.selected_sticker === sticker.id;
            return (
              <button
                key={sticker.id}
                type="button"
                disabled={!unlocked || saving}
                onClick={() =>
                  savePreferences(
                    rewards.selected_pen_color,
                    rewards.selected_paper_style,
                    sticker.id
                  )
                }
                aria-pressed={selected}
                className={`ink-focus min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold ${
                  selected
                    ? "border-[var(--accent-blue)] bg-[var(--accent-blue-soft)] text-[var(--ink)]"
                    : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)]"
                } ${
                  !unlocked
                    ? "opacity-50 cursor-not-allowed"
                    : "cursor-pointer hover:bg-[var(--accent-blue-soft)]"
                }`}
              >
                <span>{sticker.emoji}</span>
                <span>{sticker.label}</span>
                {!unlocked && <Lock className="h-3 w-3 text-[var(--ink-faint)]" />}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
