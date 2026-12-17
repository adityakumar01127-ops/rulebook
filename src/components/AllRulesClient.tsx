"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Archive,
  Award,
  Bell,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Pencil,
  Pause,
  Play,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import { getBrowserTimeZone, getTodayInTimeZone } from "@/lib/date";
import { resolveRuleForDate } from "@/lib/rule-versions";
import { isPenaltyReviewDue } from "@/lib/penalty";
import { DifficultyBadge } from "@/components/DifficultyBadge";
import { RuleComposer } from "@/components/RuleComposer";
import { RuleLifecycleModal } from "@/components/RuleLifecycleModal";
import { PenaltyReviewModal } from "@/components/PenaltyReviewModal";
import { revalidateNotebookPages } from "@/app/actions";
import type {
  OwedRule,
  ResolvedRule,
  Rule,
  RuleVersion,
  UserRewards,
} from "@/types/database";

interface AllRulesClientProps {
  initialToday: string;
  initialRules: Rule[];
  initialRuleVersions: RuleVersion[];
  initialPenaltyKeptCounts: Record<string, number>;
  initialOwedRules: OwedRule[];
  initialRewards: UserRewards;
}

const emptySubscribe = () => () => {};

export function AllRulesClient({
  initialToday,
  initialRules,
  initialRuleVersions,
  initialPenaltyKeptCounts,
  initialOwedRules,
  initialRewards,
}: AllRulesClientProps) {
  const router = useRouter();
  const today = useSyncExternalStore(
    emptySubscribe,
    () => getTodayInTimeZone(getBrowserTimeZone()),
    () => initialToday
  );

  const [rules, setRules] = useState<Rule[]>(initialRules);
  const [ruleVersions] = useState<RuleVersion[]>(initialRuleVersions);
  const [penaltyKeptCounts] = useState<Record<string, number>>(
    initialPenaltyKeptCounts
  );
  const [owedRules, setOwedRules] = useState<OwedRule[]>(initialOwedRules);
  const [rewards, setRewards] = useState<UserRewards>(initialRewards);

  const [filter, setFilter] = useState<
    "active" | "paused" | "completed" | "retired" | "all"
  >("active");
  const [penaltyReviewTarget, setPenaltyReviewTarget] = useState<{
    ruleId: string;
    title: string;
    difficulty: Rule["difficulty"];
    keptCount: number;
    targetDays: number;
  } | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [fulfillingOwedId, setFulfillingOwedId] = useState<string | null>(null);
  const [dismissingOwedId, setDismissingOwedId] = useState<string | null>(null);
  const [dismissReason, setDismissReason] = useState("");
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(
    null
  );
  const [lifecycleTarget, setLifecycleTarget] = useState<{
    resolved: ResolvedRule;
    mode: "edit" | "retire" | "restore";
  } | null>(null);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);
  const [busyOwedId, setBusyOwedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const resolvedRules = useMemo(
    () => rules.map((r) => resolveRuleForDate(r, ruleVersions, today)),
    [rules, ruleVersions, today]
  );

  const resolvedMap = useMemo(() => {
    const map = new Map<string, ResolvedRule>();
    for (const res of resolvedRules) map.set(res.rule.id, res);
    return map;
  }, [resolvedRules]);

  const openOwed = useMemo(
    () => owedRules.filter((o) => o.status === "open"),
    [owedRules]
  );

  const activeCount = resolvedRules.filter(
    (r) => r.todayStatus === "active"
  ).length;
  const pausedCount = resolvedRules.filter(
    (r) => r.todayStatus === "paused"
  ).length;
  const completedCount = resolvedRules.filter(
    (r) => r.todayStatus === "completed"
  ).length;
  const retiredCount = resolvedRules.filter(
    (r) => r.todayStatus === "retired"
  ).length;

  const visibleRules = useMemo(() => {
    if (filter === "active") {
      return resolvedRules.filter((r) => r.todayStatus === "active");
    }
    if (filter === "paused") {
      return resolvedRules.filter((r) => r.todayStatus === "paused");
    }
    if (filter === "completed") {
      return resolvedRules.filter((r) => r.todayStatus === "completed");
    }
    if (filter === "retired") {
      return resolvedRules.filter((r) => r.todayStatus === "retired");
    }
    return resolvedRules;
  }, [resolvedRules, filter]);

  async function togglePause(resolved: ResolvedRule) {
    setErrorMsg(null);
    setNotice(null);
    setBusyRuleId(resolved.rule.id);

    const action = resolved.todayStatus === "paused" ? "resume" : "pause";
    try {
      const res = await fetch("/api/rules/lifecycle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleId: resolved.rule.id,
          action,
          timezone: getBrowserTimeZone(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not schedule rule status change.");
        return;
      }

      setNotice(
        action === "pause"
          ? `Scheduled pause for "${resolved.todayTitle}" starting tomorrow. Today's check-in still counts.`
          : `Scheduled resume for "${resolved.todayTitle}" starting tomorrow.`
      );
      await revalidateNotebookPages();
      router.refresh();
    } catch {
      setErrorMsg("Network error while updating rule.");
    } finally {
      setBusyRuleId(null);
    }
  }

  async function dismissOwed(owedId: string) {
    setErrorMsg(null);
    setNotice(null);
    const trimmed = dismissReason.trim();
    if (trimmed.length < 3) {
      setErrorMsg(
        "Please enter a short honest reason (at least 3 characters) to dismiss."
      );
      return;
    }

    setBusyOwedId(owedId);
    try {
      const res = await fetch("/api/owed-rules/dismiss", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ owedRuleId: owedId, reason: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not dismiss owed rule.");
        return;
      }
      setOwedRules((prev) =>
        prev.map((o) => (o.id === owedId ? (data.owedRule as OwedRule) : o))
      );
      setDismissingOwedId(null);
      setDismissReason("");
      setNotice("Owed rule dismissed honestly. Reason saved in History.");
      await revalidateNotebookPages();
      router.refresh();
    } catch {
      setErrorMsg("Network error while dismissing owed rule.");
    } finally {
      setBusyOwedId(null);
    }
  }

  async function handleRedeemToken(owedId: string) {
    setErrorMsg(null);
    setNotice(null);
    setBusyOwedId(owedId);
    try {
      const res = await fetch("/api/rewards/use-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ owedRuleId: owedId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not use relief token.");
        return;
      }
      setOwedRules((prev) =>
        prev.map((o) => (o.id === owedId ? (data.owed_rule as OwedRule) : o))
      );
      if (data.rewards) setRewards(data.rewards as UserRewards);
      setNotice("Used 1 relief token to relieve that owed rule.");
      await revalidateNotebookPages();
      router.refresh();
    } catch {
      setErrorMsg("Network error while using token.");
    } finally {
      setBusyOwedId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-faint)]">
            Notebook Index
          </p>
          <h1 className="font-hand text-4xl font-bold text-[var(--ink)] leading-none mt-0.5">
            All Rules
          </h1>
        </div>
        <button
          type="button"
          onClick={() => {
            setShowAddForm((v) => !v);
            setFulfillingOwedId(null);
          }}
          className="ink-focus min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-blue)] px-4 text-sm font-semibold text-white shadow-xs hover:opacity-95 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{showAddForm ? "Close" : "New rule"}</span>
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
            className="ink-focus min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--paper-inset)] cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {showAddForm && (
        <RuleComposer
          onCancel={() => setShowAddForm(false)}
          onRuleCreated={(newRule) => {
            setRules((prev) => [newRule, ...prev]);
            setShowAddForm(false);
            setNotice(`Added "${newRule.title}".`);
            router.refresh();
          }}
        />
      )}

      {openOwed.length > 0 && (
        <section
          aria-labelledby="all-rules-owed"
          className="rounded-2xl border border-[var(--missed)]/40 bg-[var(--paper-elevated)] p-4 space-y-3"
        >
          <h2
            id="all-rules-owed"
            className="font-hand text-2xl font-bold text-[var(--missed)] leading-none"
          >
            Open Owed Rules ({openOwed.length})
          </h2>
          <div className="space-y-2.5">
            {openOwed.map((owed) => {
              const source = resolvedMap.get(owed.source_rule_id);
              const isFulfilling = fulfillingOwedId === owed.id;
              const isDismissing = dismissingOwedId === owed.id;

              return (
                <div
                  key={owed.id}
                  className="rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] p-3 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium text-[var(--ink)]">
                      From:{" "}
                      <span className="font-semibold">
                        {source?.todayTitle ?? "Previous rule"}
                      </span>
                    </p>
                    <DifficultyBadge difficulty={owed.difficulty} />
                  </div>

                  {isFulfilling ? (
                    <RuleComposer
                      owedRule={owed}
                      sourceRuleTitle={source?.todayTitle}
                      onCancel={() => setFulfillingOwedId(null)}
                      onRuleCreated={(newRule) => {
                        setRules((prev) => [newRule, ...prev]);
                        setOwedRules((prev) =>
                          prev.map((o) =>
                            o.id === owed.id
                              ? {
                                  ...o,
                                  status: "fulfilled",
                                  fulfilled_by_rule_id: newRule.id,
                                }
                              : o
                          )
                        );
                        setFulfillingOwedId(null);
                        setNotice(
                          `Added "${newRule.title}" and fulfilled owed rule.`
                        );
                        router.refresh();
                      }}
                    />
                  ) : isDismissing ? (
                    <div className="space-y-2">
                      <label
                        htmlFor={`rules-dismiss-${owed.id}`}
                        className="block text-xs font-semibold text-[var(--ink)]"
                      >
                        Short honest reason (required · saved in History)
                      </label>
                      <input
                        id={`rules-dismiss-${owed.id}`}
                        type="text"
                        maxLength={300}
                        value={dismissReason}
                        onChange={(e) => setDismissReason(e.target.value)}
                        placeholder="e.g. Unhealthy to stack more right now"
                        className="ink-focus w-full min-h-[44px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-3 text-sm text-[var(--ink)]"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busyOwedId === owed.id}
                          onClick={() => dismissOwed(owed.id)}
                          className="ink-focus min-h-[44px] rounded-xl bg-[var(--missed-solid)] px-3.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                        >
                          {busyOwedId === owed.id
                            ? "Dismissing..."
                            : "Confirm dismiss"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDismissingOwedId(null);
                            setDismissReason("");
                          }}
                          className="ink-focus min-h-[44px] rounded-xl border border-[var(--border-ink)] px-3.5 text-xs font-semibold text-[var(--ink)] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setFulfillingOwedId(owed.id);
                          setDismissingOwedId(null);
                        }}
                        className="ink-focus min-h-[44px] flex-1 rounded-xl bg-[var(--accent-blue)] px-3.5 text-xs font-semibold text-white cursor-pointer"
                      >
                        Add replacement ({owed.difficulty}/5)
                      </button>
                      {rewards.relief_tokens > 0 && (
                        <button
                          type="button"
                          disabled={busyOwedId === owed.id}
                          onClick={() => handleRedeemToken(owed.id)}
                          className="ink-focus min-h-[44px] inline-flex items-center gap-1 rounded-xl border border-[var(--kept)]/50 bg-[var(--kept-soft)] px-3 text-xs font-semibold text-[var(--kept)] cursor-pointer disabled:opacity-50"
                        >
                          <Award className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Use token ({rewards.relief_tokens})</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setDismissingOwedId(owed.id);
                          setFulfillingOwedId(null);
                        }}
                        className="ink-focus min-h-[44px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-3.5 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Filter tabs */}
      <div
        role="tablist"
        aria-label="Filter rules"
        className="grid grid-cols-5 gap-1 rounded-xl bg-[var(--paper-inset)] p-1 border border-[var(--border-ink)]"
      >
        {(
          [
            { id: "active", label: `Active (${activeCount})` },
            { id: "paused", label: `Paused (${pausedCount})` },
            { id: "completed", label: `Done (${completedCount})` },
            { id: "retired", label: `Retired (${retiredCount})` },
            { id: "all", label: `All (${rules.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filter === tab.id}
            onClick={() => setFilter(tab.id)}
            className={`ink-focus min-h-[44px] rounded-lg px-1 text-[10px] sm:text-xs font-semibold transition-colors cursor-pointer ${
              filter === tab.id
                ? "bg-[var(--paper-elevated)] text-[var(--ink)] shadow-xs"
                : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Rules list */}
      {visibleRules.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-ink)] bg-[var(--paper-elevated)]/70 p-6 text-center space-y-2">
          <BookOpen
            className="h-7 w-7 mx-auto text-[var(--ink-faint)]"
            aria-hidden="true"
          />
          <p className="font-hand text-2xl font-bold text-[var(--ink)]">
            {filter === "paused"
              ? "No paused rules"
              : filter === "completed"
              ? "No completed penalty rules yet"
              : filter === "retired"
              ? "No retired rules"
              : "No rules in this view yet"}
          </p>
          <p className="text-sm text-[var(--ink-muted)]">
            Paused, completed, and retired rules always preserve your past
            check-ins and wording history.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {visibleRules.map((resolved) => {
            const {
              rule,
              todayTitle,
              todayDifficulty,
              todayStatus,
              pendingTomorrow,
              versions,
            } = resolved;
            const isBusy = busyRuleId === rule.id;
            const showVersions = expandedHistoryId === rule.id;
            const isPenalty = rule.rule_type === "penalty";
            const penaltyTarget = rule.penalty_target_days ?? 5;
            const penaltyKept = isPenalty
              ? penaltyKeptCounts[rule.id] ?? 0
              : 0;
            const reviewDue = isPenaltyReviewDue(rule, today, penaltyKept);

            return (
              <li
                key={rule.id}
                className={`rounded-2xl border p-4 shadow-xs space-y-3 ${
                  isPenalty
                    ? "border-[var(--mixed)]/45 border-l-4 border-l-[var(--mixed)] bg-[var(--mixed-soft)]/20"
                    : "border-[var(--border-ink)] bg-[var(--paper-elevated)]"
                }`}
              >
                <div className="space-y-1.5">
                  <p
                    className={`text-base font-semibold leading-snug ${
                      todayStatus === "active"
                        ? "text-[var(--ink)]"
                        : "text-[var(--ink-muted)] line-through decoration-[var(--ink-faint)]"
                    }`}
                  >
                    {todayTitle}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isPenalty ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--mixed)]/50 bg-[var(--mixed-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--mixed)]">
                        Penalty · {penaltyKept}/{penaltyTarget} kept
                      </span>
                    ) : (
                      <span className="rounded-full border border-[var(--border-ink)] bg-[var(--paper-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
                        Original
                      </span>
                    )}
                    <DifficultyBadge difficulty={todayDifficulty} showLabel />
                    {todayStatus !== "active" && (
                      <span className="rounded-full bg-[var(--paper-inset)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink-muted)] capitalize">
                        {todayStatus} · history kept
                      </span>
                    )}
                    {rule.stopped_for_safety && (
                      <span className="rounded-full bg-[var(--missed-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--missed)]">
                        Stopped for safety
                      </span>
                    )}
                    {todayStatus === "active" && (
                      <Link
                        href="/reminders"
                        prefetch={false}
                        className="ink-focus inline-flex items-center gap-1 rounded-full border border-[var(--border-ink)] bg-[var(--paper-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)] hover:text-[var(--accent-blue)]"
                      >
                        <Bell className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {rule.reminder_enabled && rule.reminder_time
                            ? `Reminder ${rule.reminder_time}`
                            : "Reminder off"}
                        </span>
                      </Link>
                    )}
                    {pendingTomorrow && (
                      <span className="rounded-full bg-[var(--accent-blue-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-blue)]">
                        Tomorrow:{" "}
                        {pendingTomorrow.status !== todayStatus
                          ? pendingTomorrow.status
                          : `${pendingTomorrow.title} (${pendingTomorrow.difficulty}/5)`}
                      </span>
                    )}
                  </div>
                  {rule.retire_reason && todayStatus === "retired" && (
                    <p className="text-xs text-[var(--ink-muted)] italic">
                      Reason: &ldquo;{rule.retire_reason}&rdquo;
                    </p>
                  )}
                </div>

                {reviewDue && (
                  <div className="rounded-xl border border-[var(--mixed)]/45 bg-[var(--mixed-soft)] p-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[var(--ink)]">
                      7 days passed ({penaltyKept}/{penaltyTarget} kept) —
                      continue 7 more days or shrink?
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setPenaltyReviewTarget({
                          ruleId: rule.id,
                          title: todayTitle,
                          difficulty: todayDifficulty,
                          keptCount: penaltyKept,
                          targetDays: penaltyTarget,
                        })
                      }
                      className="ink-focus min-h-[40px] rounded-xl bg-[var(--mixed)] px-3 text-xs font-semibold text-white cursor-pointer"
                    >
                      Review penalty
                    </button>
                  </div>
                )}

                {/* Lifecycle controls */}
                <div className="flex flex-wrap gap-2">
                  {todayStatus === "completed" ? null : todayStatus !==
                    "retired" ? (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          setLifecycleTarget({ resolved, mode: "edit" })
                        }
                        className="ink-focus min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--accent-blue-soft)] cursor-pointer disabled:opacity-50"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => togglePause(resolved)}
                        aria-label={
                          todayStatus === "paused"
                            ? `Resume ${todayTitle}`
                            : `Pause ${todayTitle}`
                        }
                        className="ink-focus min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--accent-blue-soft)] cursor-pointer disabled:opacity-50"
                      >
                        {todayStatus === "paused" ? (
                          <>
                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Resume</span>
                          </>
                        ) : (
                          <>
                            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Pause</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          setLifecycleTarget({ resolved, mode: "retire" })
                        }
                        className="ink-focus min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--missed)] cursor-pointer disabled:opacity-50"
                      >
                        <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isPenalty ? "Safety stop" : "Retire"}</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        setLifecycleTarget({ resolved, mode: "restore" })
                      }
                      className="ink-focus min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-blue)] px-3.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Restore rule</span>
                    </button>
                  )}

                  {versions.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedHistoryId(showVersions ? null : rule.id)
                      }
                      className="ink-focus min-h-[44px] inline-flex items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                    >
                      <span>History ({versions.length})</span>
                      {showVersions ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </div>

                {showVersions && (
                  <ul className="rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] p-3 space-y-1.5 text-xs text-[var(--ink-muted)]">
                    {versions.map((v) => (
                      <li key={v.id} className="flex justify-between gap-2">
                        <span>
                          <strong className="text-[var(--ink)]">
                            {v.title}
                          </strong>{" "}
                          ({v.difficulty}/5 · {v.status})
                        </span>
                        <span className="shrink-0">from {v.effective_from}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {lifecycleTarget && (
        <RuleLifecycleModal
          resolved={lifecycleTarget.resolved}
          mode={lifecycleTarget.mode}
          onClose={() => setLifecycleTarget(null)}
          onUpdated={async (msg) => {
            setNotice(msg);
            await revalidateNotebookPages();
            router.refresh();
          }}
        />
      )}

      {penaltyReviewTarget && (
        <PenaltyReviewModal
          ruleId={penaltyReviewTarget.ruleId}
          currentTitle={penaltyReviewTarget.title}
          currentDifficulty={penaltyReviewTarget.difficulty}
          keptCount={penaltyReviewTarget.keptCount}
          targetDays={penaltyReviewTarget.targetDays}
          onClose={() => setPenaltyReviewTarget(null)}
          onCompleted={async (msg) => {
            setNotice(msg);
            await revalidateNotebookPages();
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
