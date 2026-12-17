"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Minus,
  PauseCircle,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  classifyDayOutcome,
  diffDaysBetweenKeys,
  formatMonthHeading,
  formatReadableDate,
  isWithinAppealWindow,
  toDateKey,
} from "@/lib/date";
import { isComebackCheckin } from "@/lib/rewards";
import { resolveRuleForDate } from "@/lib/rule-versions";
import { DifficultyBadge } from "@/components/DifficultyBadge";
import { SkipReasonModal } from "@/components/SkipReasonModal";
import { revalidateNotebookPages } from "@/app/actions";
import type {
  Checkin,
  DayOutcome,
  OwedRule,
  Rule,
  RuleVersion,
} from "@/types/database";

interface HistoryClientProps {
  today: string;
  rules: Rule[];
  ruleVersions: RuleVersion[];
  checkins: Checkin[];
  owedRules: OwedRule[];
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function HistoryClient({
  today,
  rules,
  ruleVersions,
  checkins: initialCheckins,
  owedRules: initialOwedRules,
}: HistoryClientProps) {
  const router = useRouter();
  const [initYear, initMonth] = useMemo(() => {
    const [y, m] = today.split("-").map(Number);
    return [y || 2026, (m || 1) - 1];
  }, [today]);

  const [year, setYear] = useState(initYear);
  const [monthIndex, setMonthIndex] = useState(initMonth);
  const [selectedDate, setSelectedDate] = useState<string>(today);
  const [checkins, setCheckins] = useState<Checkin[]>(initialCheckins);
  const [owedRules, setOwedRules] = useState<OwedRule[]>(initialOwedRules);
  const [appealTarget, setAppealTarget] = useState<{
    ruleId: string;
    ruleTitle: string;
    checkinDate: string;
    existing: Checkin;
    isExpired7d: boolean;
  } | null>(null);
  const [pendingRevalidateAfterAppeal, setPendingRevalidateAfterAppeal] =
    useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const ruleMap = useMemo(() => {
    const map = new Map<string, Rule>();
    for (const r of rules) map.set(r.id, r);
    return map;
  }, [rules]);

  const owedByCheckinId = useMemo(() => {
    const map = new Map<string, OwedRule>();
    for (const o of owedRules) map.set(o.checkin_id, o);
    return map;
  }, [owedRules]);

  const checkinsByDate = useMemo(() => {
    const map = new Map<string, Checkin[]>();
    for (const c of checkins) {
      const list = map.get(c.checkin_date);
      if (list) list.push(c);
      else map.set(c.checkin_date, [c]);
    }
    return map;
  }, [checkins]);

  const calendarCells = useMemo(() => {
    const firstDayWeekday = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    const cells: Array<{ day: number; dateKey: string } | null> = [];

    for (let i = 0; i < firstDayWeekday; i += 1) {
      cells.push(null);
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push({
        day,
        dateKey: toDateKey(year, monthIndex, day),
      });
    }
    return cells;
  }, [year, monthIndex]);

  const monthStats = useMemo(() => {
    let kept = 0;
    let missed = 0;
    let mixed = 0;
    let skipped = 0;
    for (const cell of calendarCells) {
      if (!cell) continue;
      const outcome = classifyDayOutcome(checkinsByDate.get(cell.dateKey) ?? []);
      if (outcome === "kept") kept += 1;
      else if (outcome === "missed") missed += 1;
      else if (outcome === "mixed") mixed += 1;
      else if (outcome === "skipped") skipped += 1;
    }
    return { kept, missed, mixed, skipped };
  }, [calendarCells, checkinsByDate]);

  // Repeated skip reasons / themes for honest reflection
  const repeatedSkipReasons = useMemo(() => {
    const counts = new Map<
      string,
      { label: string; count: number; samples: Set<string> }
    >();
    for (const c of checkins) {
      if (
        (c.status === "skipped" || c.status === "pending_skip") &&
        c.skip_reason
      ) {
        const key = (c.skip_category || c.skip_reason).trim().toLowerCase();
        const existing = counts.get(key);
        if (existing) {
          existing.count += 1;
          existing.samples.add(c.skip_reason.trim());
        } else {
          counts.set(key, {
            label: c.skip_category || c.skip_reason.trim(),
            count: 1,
            samples: new Set([c.skip_reason.trim()]),
          });
        }
      }
    }
    return Array.from(counts.values())
      .filter((item) => item.count >= 2)
      .sort((a, b) => b.count - a.count);
  }, [checkins]);

  const selectedEntries = useMemo(
    () => checkinsByDate.get(selectedDate) ?? [],
    [checkinsByDate, selectedDate]
  );
  const selectedOutcome: DayOutcome = classifyDayOutcome(selectedEntries);

  // Mark declined pending skips seen when inspected in History
  useEffect(() => {
    const unseenIds = selectedEntries
      .filter(
        (e) =>
          e.status === "pending_skip" &&
          e.skip_verdict === "declined" &&
          !e.declined_seen_at
      )
      .map((e) => e.id);
    if (unseenIds.length === 0) return;

    fetch("/api/checkins/skip/mark-seen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ checkinIds: unseenIds }),
    })
      .then(() => {
        const nowIso = new Date().toISOString();
        setCheckins((prev) =>
          prev.map((c) =>
            unseenIds.includes(c.id) ? { ...c, declined_seen_at: nowIso } : c
          )
        );
      })
      .catch(() => {});
  }, [selectedEntries]);

  function goPrevMonth() {
    if (monthIndex === 0) {
      setYear((y) => y - 1);
      setMonthIndex(11);
    } else {
      setMonthIndex((m) => m - 1);
    }
  }

  function goNextMonth() {
    if (monthIndex === 11) {
      setYear((y) => y + 1);
      setMonthIndex(0);
    } else {
      setMonthIndex((m) => m + 1);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-faint)]">
          Past Pages
        </p>
        <h1 className="font-hand text-4xl font-bold text-[var(--ink)] leading-none mt-0.5">
          History
        </h1>
      </div>

      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--accent-blue)]/30 bg-[var(--accent-blue-soft)] px-3.5 py-2.5 text-sm text-[var(--ink)]"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notice"
            className="ink-focus min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Calendar Card */}
      <section
        aria-label="Check-in calendar"
        className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={goPrevMonth}
            aria-label="Previous month"
            className="ink-focus min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)] hover:bg-[var(--accent-blue-soft)] cursor-pointer"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>

          <h2 className="font-hand text-3xl font-bold text-[var(--ink)] leading-none">
            {formatMonthHeading(year, monthIndex)}
          </h2>

          <button
            type="button"
            onClick={goNextMonth}
            aria-label="Next month"
            className="ink-focus min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)] hover:bg-[var(--accent-blue-soft)] cursor-pointer"
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Monthly counts */}
        <div className="grid grid-cols-4 gap-1.5 text-center text-[11px] font-semibold">
          <div className="rounded-xl bg-[var(--kept-soft)] text-[var(--kept)] py-2 px-1">
            {monthStats.kept} kept
          </div>
          <div className="rounded-xl bg-[var(--skipped-soft)] text-[var(--skipped)] py-2 px-1">
            {monthStats.skipped} skipped
          </div>
          <div className="rounded-xl bg-[var(--mixed-soft)] text-[var(--mixed)] py-2 px-1">
            {monthStats.mixed} mixed
          </div>
          <div className="rounded-xl bg-[var(--missed-soft)] text-[var(--missed)] py-2 px-1">
            {monthStats.missed} missed
          </div>
        </div>

        {/* Weekday header */}
        <div
          className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-faint)]"
          aria-hidden="true"
        >
          {WEEKDAYS.map((day) => (
            <div key={day} className="py-1">
              {day}
            </div>
          ))}
        </div>

        {/* Day grid */}
        <div className="grid grid-cols-7 gap-1.5">
          {calendarCells.map((cell, idx) => {
            if (!cell) {
              return <div key={`empty-${idx}`} aria-hidden="true" />;
            }

            const entries = checkinsByDate.get(cell.dateKey) ?? [];
            const outcome = classifyDayOutcome(entries);
            const isSelected = selectedDate === cell.dateKey;
            const isToday = cell.dateKey === today;

            let toneClass =
              "bg-[var(--paper-bg)] text-[var(--ink)] border-[var(--border-ink)]";
            if (outcome === "kept") {
              toneClass =
                "bg-[var(--kept-soft)] text-[var(--kept)] border-[var(--kept)]/40 font-bold";
            } else if (outcome === "missed") {
              toneClass =
                "bg-[var(--missed-soft)] text-[var(--missed)] border-[var(--missed)]/40 font-bold";
            } else if (outcome === "mixed") {
              toneClass =
                "bg-[var(--mixed-soft)] text-[var(--mixed)] border-[var(--mixed)]/45 font-bold";
            } else if (outcome === "skipped") {
              toneClass =
                "bg-[var(--skipped-soft)] text-[var(--skipped)] border-[var(--skipped)]/45 font-bold";
            }

            const doneCount = entries.filter((e) => e.status === "done").length;
            const missedCount = entries.filter(
              (e) => e.status === "missed"
            ).length;
            const skippedCount = entries.filter(
              (e) => e.status === "skipped" || e.status === "pending_skip"
            ).length;
            const ariaDesc =
              outcome === "blank"
                ? `${formatReadableDate(cell.dateKey)}: No check-ins`
                : `${formatReadableDate(
                    cell.dateKey
                  )}: ${outcome}, ${doneCount} done, ${missedCount} missed, ${skippedCount} skipped`;

            return (
              <button
                key={cell.dateKey}
                type="button"
                onClick={() => setSelectedDate(cell.dateKey)}
                aria-label={ariaDesc}
                aria-pressed={isSelected}
                className={`ink-focus min-h-[44px] rounded-xl border flex flex-col items-center justify-center gap-0.5 text-sm transition-all cursor-pointer ${toneClass} ${
                  isSelected
                    ? "ring-2 ring-[var(--accent-blue)] ring-offset-1 ring-offset-[var(--paper-elevated)]"
                    : ""
                } ${isToday ? "underline decoration-2 underline-offset-2" : ""}`}
              >
                <span>{cell.day}</span>
                {outcome === "kept" && (
                  <Check className="h-3 w-3" aria-hidden="true" />
                )}
                {outcome === "missed" && (
                  <X className="h-3 w-3" aria-hidden="true" />
                )}
                {outcome === "mixed" && (
                  <Minus className="h-3 w-3" aria-hidden="true" />
                )}
                {outcome === "skipped" && (
                  <PauseCircle className="h-3 w-3" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>

        {/* Legend */}
        <div className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1.5 pt-1 text-xs text-[var(--ink-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm bg-[var(--kept-soft)] border border-[var(--kept)]/50" />
            Kept
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm bg-[var(--skipped-soft)] border border-[var(--skipped)]/50" />
            Skipped
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm bg-[var(--mixed-soft)] border border-[var(--mixed)]/50" />
            Mixed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm bg-[var(--missed-soft)] border border-[var(--missed)]/50" />
            Missed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm bg-[var(--paper-bg)] border border-[var(--border-ink)]" />
            Blank
          </span>
        </div>
      </section>

      {/* Selected Day Entries */}
      <section
        aria-labelledby="day-detail-heading"
        className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="day-detail-heading"
            className="font-hand text-2xl font-bold text-[var(--ink)] leading-none"
          >
            {formatReadableDate(selectedDate)}
          </h2>
          {selectedOutcome !== "blank" && (
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                selectedOutcome === "kept"
                  ? "bg-[var(--kept-soft)] text-[var(--kept)]"
                  : selectedOutcome === "skipped"
                  ? "bg-[var(--skipped-soft)] text-[var(--skipped)]"
                  : selectedOutcome === "missed"
                  ? "bg-[var(--missed-soft)] text-[var(--missed)]"
                  : "bg-[var(--mixed-soft)] text-[var(--mixed)]"
              }`}
            >
              {selectedOutcome}
            </span>
          )}
        </div>

        {selectedEntries.length === 0 ? (
          <div className="py-4 text-center space-y-1.5">
            <CalendarDays
              className="h-6 w-6 mx-auto text-[var(--ink-faint)]"
              aria-hidden="true"
            />
            <p className="text-sm text-[var(--ink-muted)]">
              No check-ins recorded on this day.
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {selectedEntries.map((entry) => {
              const rule = ruleMap.get(entry.rule_id);
              const resolvedOnDay = rule
                ? resolveRuleForDate(rule, ruleVersions, entry.checkin_date)
                : null;
              const historicalTitle =
                entry.rule_title_snapshot ||
                resolvedOnDay?.todayTitle ||
                rule?.title ||
                "Rule";
              const historicalDifficulty =
                entry.rule_difficulty_snapshot ||
                resolvedOnDay?.todayDifficulty ||
                rule?.difficulty;
              const linkedOwed = owedByCheckinId.get(entry.id);
              const comeback = isComebackCheckin(
                entry.rule_id,
                entry.checkin_date,
                checkins
              );
              const canAppealMiss =
                entry.status === "missed" &&
                isWithinAppealWindow(entry.checkin_date, today, 7);
              const isPendingSkip = entry.status === "pending_skip";
              const isExpired7d =
                isPendingSkip &&
                entry.skip_verdict === "pending" &&
                diffDaysBetweenKeys(today, entry.checkin_date) > 7;

              return (
                <li
                  key={entry.id}
                  className="rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-[var(--ink)]">
                      {historicalTitle}
                    </p>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        entry.status === "done"
                          ? "bg-[var(--kept-soft)] text-[var(--kept)]"
                          : entry.status === "missed"
                          ? "bg-[var(--missed-soft)] text-[var(--missed)]"
                          : "bg-[var(--skipped-soft)] text-[var(--skipped)]"
                      }`}
                    >
                      {entry.status === "done"
                        ? "Done"
                        : entry.status === "missed"
                        ? "Couldn't"
                        : entry.status === "pending_skip"
                        ? "Pending skip"
                        : entry.is_honest_override
                        ? "Skipped (honest override)"
                        : "Skipped"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {rule?.rule_type === "penalty" ? (
                      <span className="rounded-full border border-[var(--mixed)]/50 bg-[var(--mixed-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--mixed)]">
                        Penalty
                        {rule.status === "completed" ? " · Completed" : ""}
                      </span>
                    ) : (
                      <span className="rounded-full border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
                        Original
                      </span>
                    )}
                    {historicalDifficulty && (
                      <DifficultyBadge difficulty={historicalDifficulty} />
                    )}
                    {comeback && (
                      <span className="rounded-full bg-[var(--kept-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--kept)]">
                        Comeback
                      </span>
                    )}
                    {entry.status === "missed" && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--missed-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--missed)]">
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                        Honesty
                      </span>
                    )}
                    {resolvedOnDay && resolvedOnDay.todayStatus !== "active" && (
                      <span className="text-[11px] text-[var(--ink-faint)] capitalize">
                        {resolvedOnDay.todayStatus}
                      </span>
                    )}
                  </div>

                  {entry.note && (
                    <p className="text-sm text-[var(--ink-muted)] italic border-l-2 border-[var(--rule-line)] pl-2.5">
                      &ldquo;{entry.note}&rdquo;
                    </p>
                  )}

                  {entry.skip_reason && (
                    <p className="text-xs text-[var(--ink-muted)]">
                      Skip reason: &ldquo;{entry.skip_reason}&rdquo;
                    </p>
                  )}

                  {entry.is_honest_override && entry.override_note && (
                    <p className="text-xs text-[var(--skipped)] bg-[var(--skipped-soft)] rounded-lg px-2.5 py-1.5">
                      Honest override: &ldquo;{entry.override_note}&rdquo;
                    </p>
                  )}

                  {linkedOwed?.status === "dismissed" &&
                    linkedOwed.dismiss_source === "user" &&
                    linkedOwed.dismiss_reason && (
                      <p className="text-xs text-[var(--ink-muted)] bg-[var(--paper-inset)] rounded-lg px-2.5 py-1.5">
                        Owed rule dismissed: &ldquo;{linkedOwed.dismiss_reason}
                        &rdquo;
                      </p>
                    )}

                  {linkedOwed?.status === "token_relieved" && (
                    <p className="text-xs text-[var(--kept)]">
                      Owed rule relieved with 1 relief token.
                    </p>
                  )}

                  {(canAppealMiss || isPendingSkip) && (
                    <button
                      type="button"
                      onClick={() =>
                        setAppealTarget({
                          ruleId: entry.rule_id,
                          ruleTitle: historicalTitle,
                          checkinDate: entry.checkin_date,
                          existing: entry,
                          isExpired7d,
                        })
                      }
                      className="ink-focus min-h-[40px] rounded-xl border border-[var(--accent-blue)]/40 bg-[var(--accent-blue-soft)] px-3 text-xs font-semibold text-[var(--accent-blue)] cursor-pointer"
                    >
                      {isPendingSkip
                        ? "Respond to pending skip"
                        : "Appeal this miss (7-day window)"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Repeated Skip Reasons reflection */}
      {repeatedSkipReasons.length > 0 && (
        <section
          aria-labelledby="repeated-skips-heading"
          className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-2.5"
        >
          <h2
            id="repeated-skips-heading"
            className="font-hand text-2xl font-bold text-[var(--ink)] leading-none"
          >
            Repeated Skip Reasons
          </h2>
          <p className="text-xs text-[var(--ink-muted)]">
            Patterns to reflect on gently—if a rule keeps clashing with your
            life, consider making it lighter or pausing it.
          </p>
          <ul className="space-y-1.5 text-sm">
            {repeatedSkipReasons.map((item) => (
              <li
                key={item.label}
                className="flex items-center justify-between gap-2 rounded-xl bg-[var(--paper-bg)] border border-[var(--border-ink)] px-3 py-2"
              >
                <span className="font-medium text-[var(--ink)] capitalize">
                  {item.label}
                </span>
                <span className="text-xs font-semibold text-[var(--skipped)]">
                  {item.count}×
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {appealTarget && (
        <SkipReasonModal
          ruleId={appealTarget.ruleId}
          ruleTitle={appealTarget.ruleTitle}
          checkinDate={appealTarget.checkinDate}
          existingCheckin={appealTarget.existing}
          isPastSevenDayExpired={appealTarget.isExpired7d}
          onClose={async () => {
            setAppealTarget(null);
            if (pendingRevalidateAfterAppeal) {
              setPendingRevalidateAfterAppeal(false);
              await revalidateNotebookPages();
              router.refresh();
            }
          }}
          onResolved={async ({
            checkin,
            owedRules: nextOwed,
            notice: msg,
            crisisResources,
          }) => {
            setCheckins((prev) =>
              prev.map((c) => (c.id === checkin.id ? checkin : c))
            );
            if (nextOwed) {
              setOwedRules((prev) => {
                const nextMap = new Map(nextOwed.map((o) => [o.id, o]));
                return prev.map((o) => nextMap.get(o.id) ?? o);
              });
            }
            setNotice(msg);
            if (crisisResources) {
              setPendingRevalidateAfterAppeal(true);
            } else {
              await revalidateNotebookPages();
              router.refresh();
            }
          }}
        />
      )}
    </div>
  );
}
