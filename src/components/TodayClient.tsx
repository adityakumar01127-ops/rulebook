"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Award,
  Bell,
  Check,
  Clock,
  MessageCircleHeart,
  NotebookPen,
  PauseCircle,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Stamp,
  X,
} from "lucide-react";
import {
  diffDaysBetweenKeys,
  formatReadableDate,
  getBrowserTimeZone,
  getTodayInTimeZone,
} from "@/lib/date";
import { resolveRuleForDate } from "@/lib/rule-versions";
import { isPenaltyReviewDue } from "@/lib/penalty";
import { getCurlPraiseForCheckin, isComebackCheckin } from "@/lib/rewards";
import { CoreRulesCard } from "@/components/CoreRulesCard";
import { DifficultyBadge } from "@/components/DifficultyBadge";
import { RuleComposer } from "@/components/RuleComposer";
import { SkipReasonModal } from "@/components/SkipReasonModal";
import { PenaltyReviewModal } from "@/components/PenaltyReviewModal";
import { revalidateNotebookPages } from "@/app/actions";
import type {
  Checkin,
  CheckinStatus,
  OwedRule,
  Rule,
  RuleVersion,
  UserRewards,
} from "@/types/database";

interface TodayClientProps {
  initialToday: string;
  initialRules: Rule[];
  initialRuleVersions: RuleVersion[];
  initialTodayCheckins: Checkin[];
  initialPriorCheckins: Checkin[];
  initialPenaltyKeptCounts: Record<string, number>;
  initialPendingSkips: Checkin[];
  initialOpenOwedRules: OwedRule[];
  initialRewards: UserRewards;
}

const emptySubscribe = () => () => {};

function formatRemaining48h(seenIso: string | null): string | null {
  if (!seenIso) return null;
  const deadline = new Date(seenIso).getTime() + 48 * 3600 * 1000;
  const diffMs = deadline - Date.now();
  if (diffMs <= 0) return "Expiring soon";
  const hours = Math.floor(diffMs / 3600_000);
  const mins = Math.floor((diffMs % 3600_000) / 60_000);
  return hours > 0 ? `${hours}h ${mins}m left to decide` : `${mins}m left to decide`;
}

export function TodayClient({
  initialToday,
  initialRules,
  initialRuleVersions,
  initialTodayCheckins,
  initialPriorCheckins,
  initialPenaltyKeptCounts,
  initialPendingSkips,
  initialOpenOwedRules,
  initialRewards,
}: TodayClientProps) {
  const today = useSyncExternalStore(
    emptySubscribe,
    () => getTodayInTimeZone(getBrowserTimeZone()),
    () => initialToday
  );

  const [rules, setRules] = useState<Rule[]>(initialRules);
  const [ruleVersions] = useState<RuleVersion[]>(initialRuleVersions);
  const [checkins, setCheckins] = useState<Checkin[]>(initialTodayCheckins);
  const [priorCheckins] = useState<Checkin[]>(initialPriorCheckins);
  const [penaltyKeptCounts, setPenaltyKeptCounts] = useState<
    Record<string, number>
  >(initialPenaltyKeptCounts);
  const [pendingSkips, setPendingSkips] =
    useState<Checkin[]>(initialPendingSkips);
  const [openOwedRules, setOpenOwedRules] =
    useState<OwedRule[]>(initialOpenOwedRules);
  const [rewards, setRewards] = useState<UserRewards>(initialRewards);

  const [notesDraft, setNotesDraft] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const c of initialTodayCheckins) {
      if (c.note) map[c.rule_id] = c.note;
    }
    return map;
  });

  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);
  const [busyOwedId, setBusyOwedId] = useState<string | null>(null);
  const [fulfillingOwedId, setFulfillingOwedId] = useState<string | null>(null);
  const [dismissingOwedId, setDismissingOwedId] = useState<string | null>(null);
  const [dismissReason, setDismissReason] = useState("");
  const [showNewRuleForm, setShowNewRuleForm] = useState(false);
  const [skipTarget, setSkipTarget] = useState<{
    ruleId: string;
    ruleTitle: string;
    checkinDate: string;
    existing: Checkin | null;
    isExpired7d: boolean;
  } | null>(null);
  const [pendingRevalidateAfterSkip, setPendingRevalidateAfterSkip] =
    useState(false);
  const [penaltyReviewTarget, setPenaltyReviewTarget] = useState<{
    ruleId: string;
    title: string;
    difficulty: Rule["difficulty"];
    keptCount: number;
    targetDays: number;
  } | null>(null);
  const [recheckingPending, setRecheckingPending] = useState(false);
  const [stampedRuleId, setStampedRuleId] = useState<string | null>(null);
  const [praiseByRuleId, setPraiseByRuleId] = useState<Record<string, string>>(
    () => {
      const map: Record<string, string> = {};
      for (const c of initialTodayCheckins) {
        if (c.status === "done") {
          map[c.rule_id] = getCurlPraiseForCheckin(c.rule_id, c.checkin_date);
        }
      }
      return map;
    }
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [spotlightDismissed, setSpotlightDismissed] = useState(false);
  const [dismissedFocusIds, setDismissedFocusIds] = useState<string[]>([]);
  const [startedTimers, setStartedTimers] = useState<Record<string, number>>(
    {}
  );
  const [timerTick, setTimerTick] = useState(0);

  const didAutoRecheck = useRef(false);

  const searchString = useSyncExternalStore(
    emptySubscribe,
    () => (typeof window === "undefined" ? "" : window.location.search),
    () => ""
  );

  const focusedRuleIds = useMemo(() => {
    if (spotlightDismissed || !searchString) return [];
    const params = new URLSearchParams(searchString);
    const single = params.get("focusRule");
    const grouped = params.get("focusRules");
    const dismissedSet = new Set(dismissedFocusIds);
    const ids = new Set<string>();
    if (grouped) {
      for (const id of grouped.split(",")) {
        const clean = id.trim();
        if (clean && !dismissedSet.has(clean)) ids.add(clean);
      }
    }
    if (single && single.trim() && !dismissedSet.has(single.trim())) {
      ids.add(single.trim());
    }
    return Array.from(ids);
  }, [searchString, spotlightDismissed, dismissedFocusIds]);

  const hasActiveTimer = Object.keys(startedTimers).length > 0;
  useEffect(() => {
    if (!hasActiveTimer) return;
    const id = window.setInterval(() => {
      setTimerTick((t) => t + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasActiveTimer]);

  const resolvedMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof resolveRuleForDate>>();
    for (const r of rules) {
      map.set(r.id, resolveRuleForDate(r, ruleVersions, today));
    }
    return map;
  }, [rules, ruleVersions, today]);

  const checkinByRuleId = useMemo(() => {
    const map = new Map<string, Checkin>();
    for (const c of checkins) {
      if (c.checkin_date === today) map.set(c.rule_id, c);
    }
    return map;
  }, [checkins, today]);

  const allCheckinsForComeback = useMemo(
    () => [...priorCheckins, ...checkins],
    [priorCheckins, checkins]
  );

  // Show active rules for today, plus any non-completed rule that already has a check-in logged today
  const todayRules = useMemo(() => {
    return rules
      .map((r) => resolvedMap.get(r.id)!)
      .filter(
        (res) =>
          res.todayStatus === "active" ||
          (res.todayStatus !== "completed" && checkinByRuleId.has(res.rule.id))
      );
  }, [rules, resolvedMap, checkinByRuleId]);

  const activeTodayCount = todayRules.filter(
    (res) => res.todayStatus === "active"
  ).length;
  const doneCount = todayRules.filter(
    (res) => checkinByRuleId.get(res.rule.id)?.status === "done"
  ).length;
  const missedCount = todayRules.filter(
    (res) => checkinByRuleId.get(res.rule.id)?.status === "missed"
  ).length;
  const skippedCount = todayRules.filter((res) => {
    const st = checkinByRuleId.get(res.rule.id)?.status;
    return st === "skipped" || st === "pending_skip";
  }).length;

  // Mark declined pending skips as seen when displayed (starts 48h clock)
  useEffect(() => {
    const unseenIds = pendingSkips
      .filter(
        (p) =>
          p.status === "pending_skip" &&
          p.skip_verdict === "declined" &&
          !p.declined_seen_at
      )
      .map((p) => p.id);

    if (unseenIds.length === 0) return;

    fetch("/api/checkins/skip/mark-seen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ checkinIds: unseenIds }),
    })
      .then(() => {
        const nowIso = new Date().toISOString();
        setPendingSkips((prev) =>
          prev.map((p) =>
            unseenIds.includes(p.id) ? { ...p, declined_seen_at: nowIso } : p
          )
        );
      })
      .catch(() => {});
  }, [pendingSkips]);

  // Auto-recheck pending skips when Curl may be available again
  useEffect(() => {
    if (didAutoRecheck.current) return;
    const hasPendingWithin7d = pendingSkips.some(
      (p) =>
        p.status === "pending_skip" &&
        p.skip_verdict === "pending" &&
        diffDaysBetweenKeys(today, p.checkin_date) <= 7
    );
    if (!hasPendingWithin7d) return;
    didAutoRecheck.current = true;
    void runRecheck(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function runRecheck(silent = false) {
    setRecheckingPending(true);
    if (!silent) setErrorMsg(null);
    try {
      const res = await fetch("/api/checkins/skip/recheck", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timezone: getBrowserTimeZone() }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (!silent) setErrorMsg(data.error || "Could not re-check pending skips.");
        return;
      }

      const updatedList = (data.updated ?? []) as Checkin[];
      if (updatedList.length > 0) {
        const updatedMap = new Map(updatedList.map((u) => [u.id, u]));
        setCheckins((prev) =>
          prev.map((c) => updatedMap.get(c.id) ?? c)
        );
        setPendingSkips((prev) =>
          prev
            .map((p) => updatedMap.get(p.id) ?? p)
            .filter((p) => p.status === "pending_skip")
        );
        const approvedCount = updatedList.filter(
          (u) => u.status === "skipped"
        ).length;
        const declinedCount = updatedList.filter(
          (u) => u.status === "pending_skip" && u.skip_verdict === "declined"
        ).length;
        setStatusNotice(
          `Curl reviewed ${updatedList.length} pending skip(s): ${approvedCount} approved, ${declinedCount} need your choice.`
        );
        await revalidateNotebookPages();
      } else if (!silent && data.stillUnavailable) {
        setStatusNotice(
          "Curl is still unavailable right now. Pending skips keep no penalty."
        );
      }
    } catch {
      if (!silent) setErrorMsg("Network error while re-checking with Curl.");
    } finally {
      setRecheckingPending(false);
    }
  }

  async function handleCheckin(
    ruleId: string,
    status: Extract<CheckinStatus, "done" | "missed">
  ) {
    setErrorMsg(null);
    setStatusNotice(null);
    setBusyRuleId(ruleId);

    const note = (notesDraft[ruleId] ?? "").trim();
    const timezone = getBrowserTimeZone();
    const prevOpenCount = openOwedRules.length;

    try {
      const res = await fetch("/api/checkins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleId,
          checkinDate: today,
          status,
          note: note || null,
          timezone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not save today's check-in.");
        return;
      }

      const saved = data.checkin as Checkin;
      setCheckins((prev) => {
        const filtered = prev.filter((c) => c.rule_id !== saved.rule_id);
        return [...filtered, saved];
      });
      setPendingSkips((prev) => prev.filter((p) => p.id !== saved.id));

      if (data.rewards) {
        setRewards(data.rewards as UserRewards);
      }
      const nextOwed = Array.isArray(data.owedRules)
        ? (data.owedRules as OwedRule[])
        : openOwedRules;
      setOpenOwedRules(nextOwed);

      const targetRule = rules.find((r) => r.id === ruleId);
      if (targetRule?.rule_type === "penalty") {
        const keptCount = Number(data.penaltyKeptCount ?? 0);
        setPenaltyKeptCounts((prev) => ({ ...prev, [ruleId]: keptCount }));
      }

      if (status === "done") {
        setDismissedFocusIds((prev) =>
          prev.includes(ruleId) ? prev : [...prev, ruleId]
        );
        setStartedTimers((prev) => {
          if (!(ruleId in prev)) return prev;
          const next = { ...prev };
          delete next[ruleId];
          return next;
        });
        setStampedRuleId(ruleId);
        if (data.praise) {
          setPraiseByRuleId((prev) => ({ ...prev, [ruleId]: data.praise }));
        }
        if (data.penaltyCompleted) {
          setRules((prev) =>
            prev.map((r) =>
              r.id === ruleId
                ? { ...r, status: "completed", is_active: false }
                : r
            )
          );
          setStatusNotice(
            "Penalty rule completed (5/5)! It has left Today and stays in History."
          );
        } else {
          setStatusNotice(
            data.tokenRefunded
              ? "Marked done for today — your relief token was refunded!"
              : "Marked done for today."
          );
        }
      } else if (nextOwed.length > prevOpenCount) {
        setStatusNotice(
          "Logged honestly. One owed rule of the same difficulty is ready when you are."
        );
      } else {
        setStatusNotice("Logged honestly for today.");
      }
      await revalidateNotebookPages();
    } catch {
      setErrorMsg("Network error while saving check-in.");
    } finally {
      setBusyRuleId(null);
    }
  }

  async function handleSaveNoteOnly(ruleId: string) {
    const existing = checkinByRuleId.get(ruleId);
    if (!existing || (existing.status !== "done" && existing.status !== "missed")) {
      return;
    }
    await handleCheckin(ruleId, existing.status);
  }

  async function handleDismissOwed(owedId: string) {
    setErrorMsg(null);
    setStatusNotice(null);
    const trimmed = dismissReason.trim();
    if (trimmed.length < 3) {
      setErrorMsg(
        "Please write a short honest reason (at least 3 characters) to dismiss an owed rule."
      );
      return;
    }

    setBusyOwedId(owedId);
    try {
      const res = await fetch("/api/owed-rules/dismiss", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          owedRuleId: owedId,
          reason: trimmed,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not dismiss owed rule.");
        return;
      }
      setOpenOwedRules((prev) => prev.filter((o) => o.id !== owedId));
      setDismissingOwedId(null);
      setDismissReason("");
      setStatusNotice("Owed rule dismissed honestly. Reason saved in History.");
      await revalidateNotebookPages();
    } catch {
      setErrorMsg("Network error while dismissing owed rule.");
    } finally {
      setBusyOwedId(null);
    }
  }

  async function handleUseReliefToken(owedId: string) {
    setErrorMsg(null);
    setStatusNotice(null);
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
      setOpenOwedRules((prev) => prev.filter((o) => o.id !== owedId));
      if (data.rewards) setRewards(data.rewards as UserRewards);
      setStatusNotice("Used 1 relief token to clear that owed rule.");
      await revalidateNotebookPages();
    } catch {
      setErrorMsg("Network error while redeeming relief token.");
    } finally {
      setBusyOwedId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Date & summary */}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-faint)]">
            Today&apos;s page
          </p>
          <h1 className="font-hand text-4xl font-bold text-[var(--ink)] leading-none mt-0.5">
            {formatReadableDate(today)}
          </h1>
        </div>
        {todayRules.length > 0 && (
          <p className="text-xs font-semibold text-[var(--ink-muted)] rounded-full border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-3 py-1">
            {doneCount} done · {missedCount} missed
            {skippedCount > 0 ? ` · ${skippedCount} skipped` : ""} ·{" "}
            {activeTodayCount} active
          </p>
        )}
      </div>

      <CoreRulesCard />

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[var(--missed)]/40 bg-[var(--missed-soft)] px-3.5 py-3 text-sm text-[var(--missed)]"
        >
          <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--accent-blue)]/30 bg-[var(--accent-blue-soft)] px-3.5 py-2.5 text-sm text-[var(--ink)]"
        >
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            aria-label="Dismiss notice"
            className="ink-focus min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--paper-inset)] cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Reminder tap spotlight ("Start now" and "I did it") */}
      {focusedRuleIds.length > 0 && (() => {
        const spotlightResolved = focusedRuleIds
          .map((id) => resolvedMap.get(id))
          .filter((r): r is NonNullable<typeof r> => Boolean(r))
          .filter(
            (r) =>
              r.todayStatus === "active" &&
              checkinByRuleId.get(r.rule.id)?.status !== "done"
          );
        if (spotlightResolved.length === 0) return null;
        void timerTick;
        const nowMs = Date.now();

        return (
          <section
            aria-label="Reminder action"
            className="rounded-2xl border-2 border-[var(--accent-blue)]/55 bg-[var(--paper-elevated)] p-4 shadow-sm space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell
                  className="h-4 w-4 text-[var(--accent-blue)]"
                  aria-hidden="true"
                />
                <h2 className="font-hand text-2xl font-bold text-[var(--ink)] leading-none">
                  Curl Reminder
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSpotlightDismissed(true)}
                aria-label="Close reminder prompt"
                className="ink-focus min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg hover:bg-[var(--paper-inset)] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-2.5">
              {spotlightResolved.map(({ rule, todayTitle, todayDifficulty }) => {
                const startedAt = startedTimers[rule.id];
                const elapsedSec = startedAt
                  ? Math.max(0, Math.floor((nowMs - startedAt) / 1000))
                  : 0;
                const remainingSec = Math.max(0, 120 - elapsedSec);
                const mins = Math.floor(remainingSec / 60);
                const secs = String(remainingSec % 60).padStart(2, "0");
                const isBusy = busyRuleId === rule.id;

                return (
                  <div
                    key={rule.id}
                    className="rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] p-3 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-[var(--ink)]">
                        {todayTitle}
                      </p>
                      <DifficultyBadge difficulty={todayDifficulty} />
                    </div>

                    {startedAt && (
                      <p className="text-xs font-semibold text-[var(--accent-blue)]">
                        {remainingSec > 0
                          ? `Started · ${mins}:${secs} gentle 2-minute focus`
                          : "2 minutes done! Keep going or mark it complete."}
                      </p>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          setStartedTimers((prev) => ({
                            ...prev,
                            [rule.id]: prev[rule.id] ?? Date.now(),
                          }))
                        }
                        className="ink-focus min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--accent-blue)]/45 bg-[var(--accent-blue-soft)] px-3 text-xs font-semibold text-[var(--accent-blue)] cursor-pointer disabled:opacity-50"
                      >
                        <Play className="h-4 w-4" aria-hidden="true" />
                        <span>{startedAt ? "In progress" : "Start now"}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleCheckin(rule.id, "done")}
                        className="ink-focus min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--kept)] px-3 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                        <span>I did it</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })()}

      {/* Pending Skip Appeals needing attention */}
      {pendingSkips.length > 0 && (
        <section
          aria-labelledby="pending-skips-heading"
          className="rounded-2xl border border-[var(--skipped)]/45 bg-[var(--paper-elevated)] p-4 shadow-xs space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="pending-skips-heading"
              className="font-hand text-2xl font-bold text-[var(--skipped)] leading-none flex items-center gap-1.5"
            >
              <Clock className="h-5 w-5" aria-hidden="true" />
              <span>Pending Skips ({pendingSkips.length})</span>
            </h2>
            <button
              type="button"
              disabled={recheckingPending}
              onClick={() => runRecheck(false)}
              className="ink-focus min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3 text-xs font-semibold text-[var(--accent-blue)] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${recheckingPending ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{recheckingPending ? "Checking..." : "Re-check"}</span>
            </button>
          </div>

          <ul className="space-y-2.5">
            {pendingSkips.map((item) => {
              const resolved = resolvedMap.get(item.rule_id);
              const title =
                item.rule_title_snapshot || resolved?.todayTitle || "Rule";
              const ageDays = diffDaysBetweenKeys(today, item.checkin_date);
              const isExpired7d =
                item.skip_verdict === "pending" && ageDays > 7;
              const isDeclined = item.skip_verdict === "declined";
              const remaining48h = isDeclined
                ? formatRemaining48h(item.declined_seen_at)
                : null;

              return (
                <li
                  key={item.id}
                  className="rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-[var(--ink-faint)]">
                        {formatReadableDate(item.checkin_date)}
                      </p>
                      <p className="text-sm font-semibold text-[var(--ink)]">
                        {title}
                      </p>
                      {item.skip_reason && (
                        <p className="text-xs text-[var(--ink-muted)] mt-0.5">
                          Reason: &ldquo;{item.skip_reason}&rdquo;
                        </p>
                      )}
                    </div>
                    <span className="rounded-full bg-[var(--skipped-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--skipped)]">
                      {isDeclined
                        ? "Declined · decide"
                        : isExpired7d
                        ? "Past 7 days"
                        : "Pending Curl"}
                    </span>
                  </div>

                  {isDeclined && item.skip_reply && (
                    <p className="text-xs text-[var(--ink)] bg-[var(--mixed-soft)] rounded-lg px-2.5 py-2">
                      Curl: {item.skip_reply}
                      {remaining48h ? ` (${remaining48h})` : ""}
                    </p>
                  )}

                  {isExpired7d && (
                    <p className="text-xs text-[var(--mixed)]">
                      Curl couldn&apos;t review this within 7 days. Accept the
                      miss or use your honest override.
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setSkipTarget({
                        ruleId: item.rule_id,
                        ruleTitle: title,
                        checkinDate: item.checkin_date,
                        existing: item,
                        isExpired7d,
                      })
                    }
                    className="ink-focus min-h-[44px] w-full rounded-xl bg-[var(--accent-blue)] px-3.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    {isDeclined || isExpired7d
                      ? "Respond now"
                      : "Update or respond"}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Open Owed Rules */}
      {openOwedRules.length > 0 && (
        <section
          aria-labelledby="owed-rules-heading"
          className="rounded-2xl border-2 border-[var(--missed)]/35 bg-[var(--paper-elevated)] p-4 shadow-xs space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="owed-rules-heading"
              className="font-hand text-2xl font-bold text-[var(--missed)] leading-none"
            >
              Owed Rules ({openOwedRules.length})
            </h2>
            <Link
              href="/curl?prompt=My%20owed%20rules%20are%20piling%20up.%20Can%20you%20help%20me%20find%20gentler%20rules%3F"
              className="ink-focus min-h-[40px] inline-flex items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-[var(--accent-blue)] hover:bg-[var(--accent-blue-soft)]"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Ask Curl</span>
            </Link>
          </div>
          <p className="text-xs text-[var(--ink-muted)] leading-relaxed">
            Add one new rule of the same difficulty, spend a relief token, or
            dismiss with a short honest reason.
          </p>

          <div className="space-y-3">
            {openOwedRules.map((owed) => {
              const sourceResolved = resolvedMap.get(owed.source_rule_id);
              const isFulfilling = fulfillingOwedId === owed.id;
              const isDismissing = dismissingOwedId === owed.id;

              return (
                <div
                  key={owed.id}
                  className="rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] p-3.5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-[var(--ink)]">
                        Missed:{" "}
                        <span className="font-normal">
                          {sourceResolved?.todayTitle ?? "Previous rule"}
                        </span>
                      </p>
                      <DifficultyBadge difficulty={owed.difficulty} showLabel />
                    </div>
                  </div>

                  {isFulfilling ? (
                    <RuleComposer
                      owedRule={owed}
                      sourceRuleTitle={sourceResolved?.todayTitle}
                      onCancel={() => setFulfillingOwedId(null)}
                      onRuleCreated={(newRule) => {
                        setRules((prev) => [newRule, ...prev]);
                        setOpenOwedRules((prev) =>
                          prev.filter((o) => o.id !== owed.id)
                        );
                        setFulfillingOwedId(null);
                        setStatusNotice(
                          `Added "${newRule.title}" and fulfilled owed rule.`
                        );
                      }}
                    />
                  ) : isDismissing ? (
                    <div className="space-y-2.5 pt-1">
                      <label
                        htmlFor={`dismiss-reason-${owed.id}`}
                        className="block text-xs font-semibold text-[var(--ink)]"
                      >
                        Short honest reason (required · saved in History)
                      </label>
                      <input
                        id={`dismiss-reason-${owed.id}`}
                        type="text"
                        required
                        minLength={3}
                        maxLength={300}
                        value={dismissReason}
                        onChange={(e) => setDismissReason(e.target.value)}
                        placeholder="e.g. Overcommitted this week and losing sleep"
                        className="ink-focus w-full min-h-[44px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-3 text-sm text-[var(--ink)]"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busyOwedId === owed.id}
                          onClick={() => handleDismissOwed(owed.id)}
                          className="ink-focus min-h-[44px] rounded-xl bg-[var(--missed-solid)] px-4 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50 cursor-pointer"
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
                          className="ink-focus min-h-[44px] rounded-xl border border-[var(--border-ink)] px-4 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--paper-inset)] cursor-pointer"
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
                        className="ink-focus min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent-blue)] px-3.5 text-xs sm:text-sm font-semibold text-white hover:opacity-95 cursor-pointer"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        <span>Add rule ({owed.difficulty}/5)</span>
                      </button>

                      {rewards.relief_tokens > 0 && (
                        <button
                          type="button"
                          disabled={busyOwedId === owed.id}
                          onClick={() => handleUseReliefToken(owed.id)}
                          className="ink-focus min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--kept)]/50 bg-[var(--kept-soft)] px-3 text-xs font-semibold text-[var(--kept)] hover:opacity-90 cursor-pointer disabled:opacity-50"
                        >
                          <Award className="h-4 w-4" aria-hidden="true" />
                          <span>Use token ({rewards.relief_tokens})</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setDismissingOwedId(owed.id);
                          setFulfillingOwedId(null);
                        }}
                        className="ink-focus min-h-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-3.5 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-inset)] cursor-pointer"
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

      {/* Today's Checklist Header + Quick Add */}
      <section aria-labelledby="today-rules-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="today-rules-heading"
            className="font-hand text-3xl font-bold text-[var(--ink)] leading-none"
          >
            Daily Check-In
          </h2>
          <button
            type="button"
            onClick={() => setShowNewRuleForm((v) => !v)}
            className="ink-focus min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-3.5 text-sm font-semibold text-[var(--accent-blue)] hover:bg-[var(--accent-blue-soft)] transition-colors cursor-pointer"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{showNewRuleForm ? "Close" : "Add rule"}</span>
          </button>
        </div>

        {showNewRuleForm && (
          <RuleComposer
            onCancel={() => setShowNewRuleForm(false)}
            onRuleCreated={(newRule) => {
              setRules((prev) => [newRule, ...prev]);
              setShowNewRuleForm(false);
              setStatusNotice(`Added "${newRule.title}" to your Rule Book.`);
            }}
          />
        )}

        {todayRules.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border-ink)] bg-[var(--paper-elevated)]/70 p-6 text-center space-y-3">
            <NotebookPen
              className="h-8 w-8 mx-auto text-[var(--ink-faint)]"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="font-hand text-2xl font-bold text-[var(--ink)]">
                Your notebook is blank
              </p>
              <p className="text-sm text-[var(--ink-muted)] max-w-xs mx-auto">
                Start with one small rule you know you can finish today.
              </p>
            </div>
            {!showNewRuleForm && (
              <button
                type="button"
                onClick={() => setShowNewRuleForm(true)}
                className="ink-focus min-h-[48px] inline-flex items-center gap-2 rounded-xl bg-[var(--accent-blue)] px-5 text-sm font-semibold text-white cursor-pointer"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Write your first rule</span>
              </button>
            )}
          </div>
        ) : (
          <ul className="space-y-3.5">
            {todayRules.map((resolved) => {
              const { rule, todayTitle, todayDifficulty, todayStatus, pendingTomorrow } =
                resolved;
              const entry = checkinByRuleId.get(rule.id);
              const isBusy = busyRuleId === rule.id;
              const currentNote = notesDraft[rule.id] ?? "";
              const savedNote = entry?.note ?? "";
              const noteDirty =
                Boolean(entry) &&
                (entry?.status === "done" || entry?.status === "missed") &&
                currentNote.trim() !== savedNote.trim();

              const isComeback = isComebackCheckin(
                rule.id,
                today,
                allCheckinsForComeback
              );
              const showStamp =
                entry?.status === "done" &&
                (stampedRuleId === rule.id || Boolean(praiseByRuleId[rule.id]));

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
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1.5">
                      <p className="text-base font-semibold text-[var(--ink)] leading-snug">
                        {todayTitle}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isPenalty ? (
                          <span
                            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--mixed)]/50 bg-[var(--mixed-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--mixed)]"
                            aria-label={`Penalty rule: ${penaltyKept} of ${penaltyTarget} kept days`}
                          >
                            <span>Penalty</span>
                            <span>
                              {penaltyKept}/{penaltyTarget}
                            </span>
                            <span
                              className="inline-flex items-center gap-0.5"
                              aria-hidden="true"
                            >
                              {[1, 2, 3, 4, 5].map((dot) => (
                                <span
                                  key={dot}
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    dot <= penaltyKept
                                      ? "bg-[var(--mixed)]"
                                      : "bg-[var(--border-ink)]"
                                  }`}
                                />
                              ))}
                            </span>
                          </span>
                        ) : (
                          <span className="rounded-full border border-[var(--border-ink)] bg-[var(--paper-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
                            Original
                          </span>
                        )}
                        <DifficultyBadge difficulty={todayDifficulty} />
                        {todayStatus !== "active" && (
                          <span className="rounded-full bg-[var(--paper-inset)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)] capitalize">
                            {todayStatus}
                          </span>
                        )}
                        {pendingTomorrow && (
                          <span className="rounded-full bg-[var(--accent-blue-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-blue)]">
                            Tomorrow:{" "}
                            {pendingTomorrow.status !== todayStatus
                              ? pendingTomorrow.status
                              : `${pendingTomorrow.title} (${pendingTomorrow.difficulty}/5)`}
                          </span>
                        )}

                        {entry?.status === "done" && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full bg-[var(--kept-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--kept)] ${
                              stampedRuleId === rule.id ? "stamp-pop" : ""
                            }`}
                          >
                            <Stamp className="h-3 w-3" aria-hidden="true" />
                            <span>Kept</span>
                          </span>
                        )}

                        {isComeback && (
                          <span className="stamp-pop inline-flex items-center gap-1 rounded-full border border-[var(--kept)]/40 bg-[var(--kept-soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--kept)]">
                            <span>Comeback</span>
                          </span>
                        )}

                        {entry?.status === "missed" && (
                          <span className="stamp-pop inline-flex items-center gap-1 rounded-full bg-[var(--missed-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--missed)]">
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            <span>Honesty</span>
                          </span>
                        )}

                        {entry?.status === "skipped" && (
                          <span className="rounded-full bg-[var(--skipped-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--skipped)]">
                            {entry.is_honest_override
                              ? "Skipped (honest override)"
                              : "Skipped"}
                          </span>
                        )}

                        {entry?.status === "pending_skip" && (
                          <span className="rounded-full bg-[var(--skipped-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--skipped)]">
                            Pending skip
                          </span>
                        )}
                      </div>
                    </div>

                    <Link
                      href={`/curl?prompt=${encodeURIComponent(
                        `Can you help me finish my rule "${todayTitle}" (difficulty ${todayDifficulty}/5) today?`
                      )}`}
                      aria-label={`Ask Curl about ${todayTitle}`}
                      title="Ask Curl about this rule"
                      className="ink-focus min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--accent-blue)] hover:bg-[var(--accent-blue-soft)] transition-colors shrink-0"
                    >
                      <MessageCircleHeart className="h-5 w-5" aria-hidden="true" />
                    </Link>
                  </div>

                  {showStamp && praiseByRuleId[rule.id] && (
                    <p className="text-xs italic text-[var(--kept)] bg-[var(--kept-soft)]/60 rounded-xl px-3 py-1.5">
                      Curl: {praiseByRuleId[rule.id]}
                    </p>
                  )}

                  {isPenalty && (
                    <p className="text-xs text-[var(--ink-muted)]">
                      Complete {penaltyTarget} kept days (any days) · missing or
                      skipping never adds an owed rule.
                    </p>
                  )}

                  {reviewDue && (
                    <div className="rounded-xl border border-[var(--mixed)]/45 bg-[var(--mixed-soft)] p-3 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[var(--ink)]">
                        7 days passed ({penaltyKept}/{penaltyTarget} kept).
                        Continue 7 more days or shrink?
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

                  {/* 3 check-in choices */}
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-pressed={entry?.status === "done"}
                      onClick={() => handleCheckin(rule.id, "done")}
                      className={`ink-focus min-h-[48px] inline-flex items-center justify-center gap-1 rounded-xl border px-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        entry?.status === "done"
                          ? "border-[var(--kept-solid)] bg-[var(--kept-solid)] text-white shadow-xs"
                          : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)] hover:bg-[var(--kept-soft)] hover:text-[var(--kept)]"
                      }`}
                    >
                      <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>I did it</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      aria-pressed={entry?.status === "missed"}
                      onClick={() => handleCheckin(rule.id, "missed")}
                      className={`ink-focus min-h-[48px] inline-flex items-center justify-center gap-1 rounded-xl border px-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        entry?.status === "missed"
                          ? "border-[var(--missed-solid)] bg-[var(--missed-solid)] text-white shadow-xs"
                          : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)] hover:bg-[var(--missed-soft)] hover:text-[var(--missed)]"
                      }`}
                    >
                      <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>I couldn&apos;t</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      aria-pressed={
                        entry?.status === "skipped" ||
                        entry?.status === "pending_skip"
                      }
                      onClick={() =>
                        setSkipTarget({
                          ruleId: rule.id,
                          ruleTitle: todayTitle,
                          checkinDate: today,
                          existing: entry ?? null,
                          isExpired7d: false,
                        })
                      }
                      className={`ink-focus min-h-[48px] inline-flex items-center justify-center gap-1 rounded-xl border px-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        entry?.status === "skipped" ||
                        entry?.status === "pending_skip"
                          ? "border-[var(--skipped)] bg-[var(--skipped)] text-white shadow-xs"
                          : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)] hover:bg-[var(--skipped-soft)] hover:text-[var(--skipped)]"
                      }`}
                    >
                      <PauseCircle
                        className="h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>Skip</span>
                    </button>
                  </div>

                  {/* Optional honest note */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`note-${rule.id}`}
                      className="block text-xs font-semibold text-[var(--ink-muted)]"
                    >
                      Honest note (optional · editable today)
                    </label>
                    <div className="flex gap-2">
                      <input
                        id={`note-${rule.id}`}
                        type="text"
                        maxLength={500}
                        value={currentNote}
                        onChange={(e) =>
                          setNotesDraft((prev) => ({
                            ...prev,
                            [rule.id]: e.target.value,
                          }))
                        }
                        placeholder="What helped or got in the way?"
                        className="ink-focus flex-1 min-h-[44px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3 text-sm text-[var(--ink)] placeholder:text-[var(--ink-faint)]"
                      />
                      {noteDirty && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleSaveNoteOnly(rule.id)}
                          className="ink-focus min-h-[44px] rounded-xl border border-[var(--accent-blue)] bg-[var(--accent-blue-soft)] px-3.5 text-xs font-semibold text-[var(--accent-blue)] hover:opacity-90 cursor-pointer disabled:opacity-50"
                        >
                          Save note
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/rewards"
          prefetch={false}
          className="ink-focus min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--kept-soft)] transition-colors"
        >
          <Award className="h-4 w-4 text-[var(--kept)]" aria-hidden="true" />
          <span>
            {rewards.relief_tokens}/3 tokens · {rewards.max_kept_ever} kept
          </span>
        </Link>

        <Link
          href="/curl"
          prefetch={false}
          className="ink-focus min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-4 text-sm font-semibold text-[var(--ink)] hover:bg-[var(--accent-blue-soft)] transition-colors"
        >
          <Sparkles
            className="h-4 w-4 text-[var(--accent-blue)]"
            aria-hidden="true"
          />
          <span>Open Curl</span>
        </Link>
      </div>

      {skipTarget && (
        <SkipReasonModal
          ruleId={skipTarget.ruleId}
          ruleTitle={skipTarget.ruleTitle}
          checkinDate={skipTarget.checkinDate}
          existingCheckin={skipTarget.existing}
          isPastSevenDayExpired={skipTarget.isExpired7d}
          onClose={async () => {
            setSkipTarget(null);
            if (pendingRevalidateAfterSkip) {
              setPendingRevalidateAfterSkip(false);
              await revalidateNotebookPages();
            }
          }}
          onResolved={async ({
            checkin,
            rewards: nextRewards,
            owedRules,
            notice,
            crisisResources,
          }) => {
            if (checkin.checkin_date === today) {
              setCheckins((prev) => {
                const filtered = prev.filter(
                  (c) => c.rule_id !== checkin.rule_id
                );
                return [...filtered, checkin];
              });
            }
            if (checkin.status === "pending_skip") {
              setPendingSkips((prev) => {
                const filtered = prev.filter((p) => p.id !== checkin.id);
                return [checkin, ...filtered];
              });
            } else {
              setPendingSkips((prev) => prev.filter((p) => p.id !== checkin.id));
            }
            if (nextRewards) setRewards(nextRewards);
            if (owedRules) setOpenOwedRules(owedRules);
            setStatusNotice(notice);
            if (crisisResources) {
              // Defer server revalidation until the user closes the crisis support card
              setPendingRevalidateAfterSkip(true);
            } else {
              await revalidateNotebookPages();
            }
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
            setStatusNotice(msg);
            await revalidateNotebookPages();
          }}
        />
      )}
    </div>
  );
}
