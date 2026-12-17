import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  addDaysToDateKey,
  classifyDayOutcome,
  diffDaysBetweenKeys,
  isWithinAppealWindow,
} = require("../.test-dist/lib/date.js");
const {
  getCurlPraiseForCheckin,
  isComebackCheckin,
  isPaperUnlocked,
  isPenUnlocked,
  isStickerUnlocked,
} = require("../.test-dist/lib/rewards.js");
const {
  getCrisisResourcesForCountry,
  inferCountryCode,
} = require("../.test-dist/lib/crisis-resources.js");
const { resolveRuleForDate } = require("../.test-dist/lib/rule-versions.js");
const {
  countKeptDaysForRule,
  isPenaltyReviewDue,
} = require("../.test-dist/lib/penalty.js");
const {
  CHALLENGE_REMINDER_MESSAGES,
  GENTLE_REMINDER_MESSAGES,
  buildWebPushPayload,
  isSensitiveHealthRule,
  isWithinQuietHours,
  pickReminderMessage,
  resolveEffectiveReminderTone,
} = require("../.test-dist/lib/reminders.js");

test("date helpers: 7-day appeal window boundaries", () => {
  const today = "2026-12-17";
  assert.equal(addDaysToDateKey(today, -7), "2026-12-10");
  assert.equal(addDaysToDateKey(today, -8), "2026-12-09");
  assert.equal(diffDaysBetweenKeys(today, "2026-12-10"), 7);
  assert.equal(isWithinAppealWindow("2026-12-17", today, 7), true);
  assert.equal(isWithinAppealWindow("2026-12-10", today, 7), true);
  assert.equal(isWithinAppealWindow("2026-12-09", today, 7), false);
  assert.equal(isWithinAppealWindow("2026-12-18", today, 7), false);
});

test("classifyDayOutcome handles kept, skipped, mixed, missed, blank", () => {
  assert.equal(classifyDayOutcome([]), "blank");
  assert.equal(classifyDayOutcome([{ status: "done" }]), "kept");
  assert.equal(
    classifyDayOutcome([{ status: "done" }, { status: "skipped" }]),
    "kept"
  );
  assert.equal(
    classifyDayOutcome([{ status: "done" }, { status: "pending_skip" }]),
    "kept"
  );
  assert.equal(classifyDayOutcome([{ status: "skipped" }]), "skipped");
  assert.equal(classifyDayOutcome([{ status: "pending_skip" }]), "skipped");
  assert.equal(classifyDayOutcome([{ status: "missed" }]), "missed");
  assert.equal(
    classifyDayOutcome([{ status: "missed" }, { status: "done" }]),
    "mixed"
  );
  assert.equal(
    classifyDayOutcome([{ status: "missed" }, { status: "skipped" }]),
    "mixed"
  );
});

test("rewards: unlocks at 10, 30, 100 and comeback stamp across skipped days", () => {
  assert.equal(isPenUnlocked("classic-blue", 0), true);
  assert.equal(isPenUnlocked("forest-ink", 9), false);
  assert.equal(isPenUnlocked("forest-ink", 10), true);

  assert.equal(isPaperUnlocked("ivory-grid", 29), false);
  assert.equal(isPaperUnlocked("ivory-grid", 30), true);

  assert.equal(isStickerUnlocked("wax-seal", 99), false);
  assert.equal(isStickerUnlocked("wax-seal", 100), true);

  const checkins = [
    { rule_id: "r1", checkin_date: "2026-12-15", status: "missed" },
    { rule_id: "r1", checkin_date: "2026-12-16", status: "skipped" },
    { rule_id: "r1", checkin_date: "2026-12-17", status: "done" },
  ];
  assert.equal(isComebackCheckin("r1", "2026-12-17", checkins), true);
  assert.equal(
    isComebackCheckin("r1", "2026-12-17", [
      { rule_id: "r1", checkin_date: "2026-12-16", status: "done" },
      { rule_id: "r1", checkin_date: "2026-12-17", status: "done" },
    ]),
    false
  );
  assert.ok(getCurlPraiseForCheckin("r1", "2026-12-17").length > 5);
});

test("crisis resources: country inference and international fallback", () => {
  assert.equal(inferCountryCode({ timezone: "Asia/Kolkata" }), "IN");
  assert.equal(inferCountryCode({ locale: "en-GB" }), "GB");
  assert.equal(inferCountryCode({ headerCountry: "CA" }), "CA");
  assert.equal(inferCountryCode({}), "INTL");

  const inRes = getCrisisResourcesForCountry("IN");
  assert.equal(inRes.emergencyNumber, "112");
  const intlRes = getCrisisResourcesForCountry("ZZ");
  assert.equal(intlRes.code, "INTL");
});

test("rule-versions: resolves today active wording vs tomorrow scheduled edit", () => {
  const rule = {
    id: "r1",
    user_id: "u1",
    title: "Read 5 pages",
    difficulty: 2,
    is_active: true,
    status: "active",
    paused_at: null,
    retired_at: null,
    retire_reason: null,
    stopped_for_safety: false,
    created_at: "2026-12-10T00:00:00Z",
    updated_at: "2026-12-10T00:00:00Z",
  };
  const versions = [
    {
      id: "v1",
      user_id: "u1",
      rule_id: "r1",
      title: "Read 5 pages",
      difficulty: 2,
      status: "active",
      effective_from: "2026-12-10",
      change_reason: null,
      created_at: "2026-12-10T00:00:00Z",
    },
    {
      id: "v2",
      user_id: "u1",
      rule_id: "r1",
      title: "Read 10 pages",
      difficulty: 3,
      status: "active",
      effective_from: "2026-12-18",
      change_reason: null,
      created_at: "2026-12-17T10:00:00Z",
    },
  ];
  const on17 = resolveRuleForDate(rule, versions, "2026-12-17");
  assert.equal(on17.todayTitle, "Read 5 pages");
  assert.equal(on17.todayDifficulty, 2);
  assert.equal(on17.pendingTomorrow?.title, "Read 10 pages");

  const on18 = resolveRuleForDate(rule, versions, "2026-12-18");
  assert.equal(on18.todayTitle, "Read 10 pages");
  assert.equal(on18.todayDifficulty, 3);
  assert.equal(on18.pendingTomorrow, null);
});

test("penalty helpers: counts kept days and detects 7-day review due", () => {
  const checkins = [
    { rule_id: "p1", status: "done" },
    { rule_id: "p1", status: "missed" },
    { rule_id: "p1", status: "done" },
    { rule_id: "p1", status: "skipped" },
    { rule_id: "o1", status: "done" },
  ];
  assert.equal(countKeptDaysForRule("p1", checkins), 2);
  assert.equal(countKeptDaysForRule("missing", checkins), 0);

  const activePenalty = {
    rule_type: "penalty",
    status: "active",
    penalty_review_due_date: "2026-12-17",
    penalty_target_days: 5,
  };
  assert.equal(isPenaltyReviewDue(activePenalty, "2026-12-16", 2), false);
  assert.equal(isPenaltyReviewDue(activePenalty, "2026-12-17", 2), true);
  assert.equal(isPenaltyReviewDue(activePenalty, "2026-12-17", 5), false);
  assert.equal(
    isPenaltyReviewDue({ ...activePenalty, rule_type: "original" }, "2026-12-17", 0),
    false
  );
  assert.equal(
    isPenaltyReviewDue({ ...activePenalty, status: "completed" }, "2026-12-17", 4),
    false
  );
});

test("reminders: copy under 60 chars, tone guardrails, quiet hours, rotation & privacy", () => {
  for (const item of [...GENTLE_REMINDER_MESSAGES, ...CHALLENGE_REMINDER_MESSAGES]) {
    assert.ok(
      item.text.length > 0 && item.text.length < 60,
      `Expected < 60 chars: ${item.text}`
    );
  }

  assert.equal(isSensitiveHealthRule("Drink a glass of water"), true);
  assert.equal(isSensitiveHealthRule("Evening jog"), true);
  assert.equal(isSensitiveHealthRule("In bed by 10pm for sleep"), true);
  assert.equal(isSensitiveHealthRule("Read 5 pages"), false);

  // Forced Gentle after skip or on health/food/sleep/exercise rules
  assert.equal(
    resolveEffectiveReminderTone({
      preferredTone: "challenge",
      anyAfterSkip: true,
      ruleTitles: ["Read 5 pages"],
    }),
    "gentle"
  );
  assert.equal(
    resolveEffectiveReminderTone({
      preferredTone: "challenge",
      anyAfterSkip: false,
      ruleTitles: ["Walk 15 minutes"],
    }),
    "gentle"
  );
  assert.equal(
    resolveEffectiveReminderTone({
      preferredTone: "challenge",
      anyAfterSkip: false,
      ruleTitles: ["Read 5 pages"],
    }),
    "challenge"
  );

  // Quiet hours wrap-around (22:00 to 07:00)
  assert.equal(
    isWithinQuietHours({
      nowHHMM: "23:15",
      quietHoursEnabled: true,
      quietStart: "22:00",
      quietEnd: "07:00",
    }),
    true
  );
  assert.equal(
    isWithinQuietHours({
      nowHHMM: "06:59",
      quietHoursEnabled: true,
      quietStart: "22:00",
      quietEnd: "07:00",
    }),
    true
  );
  assert.equal(
    isWithinQuietHours({
      nowHHMM: "07:00",
      quietHoursEnabled: true,
      quietStart: "22:00",
      quietEnd: "07:00",
    }),
    false
  );

  // Message rotation avoids consecutive-day repeats
  const picked = pickReminderMessage({
    tone: "gentle",
    excludedKeys: [GENTLE_REMINDER_MESSAGES[0].key, GENTLE_REMINDER_MESSAGES[1].key],
    seed: "rotation-test",
  });
  assert.notEqual(picked.key, GENTLE_REMINDER_MESSAGES[0].key);
  assert.notEqual(picked.key, GENTLE_REMINDER_MESSAGES[1].key);

  // Lock screen privacy hides rule text unless opted in
  const privatePayload = buildWebPushPayload({
    rules: [{ id: "r1", title: "Private therapy journal" }],
    messageText: picked.text,
    showRuleOnLockScreen: false,
    deliveryDate: "2026-12-17",
    notificationSeq: 1,
  });
  assert.equal(privatePayload.title, "Rule Book · Curl");
  assert.equal(privatePayload.url, "/?focusRule=r1&fromReminder=1");

  const groupedPrivate = buildWebPushPayload({
    rules: [
      { id: "r1", title: "Private therapy journal" },
      { id: "r2", title: "Evening tidy" },
    ],
    messageText: picked.text,
    showRuleOnLockScreen: false,
    deliveryDate: "2026-12-17",
    notificationSeq: 1,
  });
  assert.equal(groupedPrivate.title, "Rule Book · 2 rules waiting");
  assert.equal(groupedPrivate.ruleIds.length, 2);
});
