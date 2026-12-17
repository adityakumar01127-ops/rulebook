import type { ReminderSettings, ReminderTone } from "@/types/database";

export interface ReminderTemplate {
  key: string;
  text: string;
}

// Every reminder stays strictly under 60 characters and focuses on identity, choice, and small first steps.
export const GENTLE_REMINDER_MESSAGES: ReminderTemplate[] = [
  { key: "g_small_step", text: "One small step is enough to start." },
  { key: "g_chose_reason", text: "You chose this for a reason. Ready?" },
  { key: "g_two_quiet_min", text: "Two quiet minutes is a real start." },
  { key: "g_choice_for_you", text: "This is a choice you made for you." },
  { key: "g_show_up_small", text: "Show up small today. That counts too." },
  { key: "g_easiest_minute", text: "Begin with the easiest first minute." },
  { key: "g_notebook_open", text: "Your rulebook is open whenever you are." },
  { key: "g_honest_promise", text: "Keep one honest promise to yourself." },
];

export const CHALLENGE_REMINDER_MESSAGES: ReminderTemplate[] = [
  { key: "c_keep_word", text: "You wrote it. Can you keep your word today?" },
  { key: "c_yesterdays_you", text: "Yesterday's you made a promise. Your move." },
  { key: "c_excuses_style", text: "Excuses are easy. Is that your style?" },
  { key: "c_two_minutes", text: "Just 2 minutes. Too hard for you?" },
  { key: "c_two_min_page", text: "Put two honest minutes on the page today." },
  { key: "c_your_standard", text: "You picked this standard. Back it up today." },
  { key: "c_begin_right_now", text: "No shortcuts needed—just begin right now." },
  { key: "c_follow_through", text: "Be the person who follows through today." },
];

const SENSITIVE_HEALTH_REGEX =
  /\b(food|eat|eating|meal|meals|breakfast|lunch|dinner|snack|fast|fasting|diet|dieting|calorie|calories|nutrition|water|hydrate|hydration|drink|drinks|exercise|exercising|workout|workouts|gym|run|running|jog|jogging|walk|walking|stretch|stretching|yoga|cardio|lift|lifting|swim|swimming|bike|biking|cycling|steps|movement|sleep|sleeping|bed|bedtime|nap|rest|resting|wake|waking|insomnia|health|healthy|med|meds|medicine|medication|pill|pills|vitamin|vitamins|therapy|therapist|doctor|ill|illness|sick|symptom|symptoms|pain|breathe|breathing|mental|anxiety|mood|recovery)\b/i;

export function getDefaultReminderSettings(
  userId: string,
  timezone = "UTC"
): ReminderSettings {
  return {
    user_id: userId,
    enabled: false,
    tone: "gentle",
    show_rule_on_lock_screen: false,
    quiet_hours_enabled: false,
    quiet_start: "22:00",
    quiet_end: "07:00",
    timezone,
    updated_at: new Date(0).toISOString(),
  };
}

export function isValidHHMM(value: string): boolean {
  return /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);
}

export function hhmmToMinutes(value: string): number {
  const [hh, mm] = value.split(":").map(Number);
  return hh * 60 + mm;
}

export function isWithinQuietHours(params: {
  nowHHMM: string;
  quietHoursEnabled: boolean;
  quietStart: string;
  quietEnd: string;
}): boolean {
  if (!params.quietHoursEnabled) return false;
  if (
    !isValidHHMM(params.nowHHMM) ||
    !isValidHHMM(params.quietStart) ||
    !isValidHHMM(params.quietEnd)
  ) {
    return false;
  }

  const nowMin = hhmmToMinutes(params.nowHHMM);
  const startMin = hhmmToMinutes(params.quietStart);
  const endMin = hhmmToMinutes(params.quietEnd);

  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return nowMin >= startMin && nowMin < endMin;
  }
  return nowMin >= startMin || nowMin < endMin;
}

export function isSensitiveHealthRule(title: string): boolean {
  return SENSITIVE_HEALTH_REGEX.test(title);
}

export function resolveEffectiveReminderTone(params: {
  preferredTone: ReminderTone;
  anyAfterSkip: boolean;
  ruleTitles: string[];
}): ReminderTone {
  if (params.preferredTone === "gentle") return "gentle";
  if (params.anyAfterSkip) return "gentle";
  if (params.ruleTitles.some((t) => isSensitiveHealthRule(t))) {
    return "gentle";
  }
  return "challenge";
}

function stableHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function pickReminderMessage(params: {
  tone: ReminderTone;
  excludedKeys?: string[];
  seed?: string;
}): ReminderTemplate {
  const pool =
    params.tone === "challenge"
      ? CHALLENGE_REMINDER_MESSAGES
      : GENTLE_REMINDER_MESSAGES;

  const excluded = new Set(params.excludedKeys ?? []);
  const fresh = pool.filter((item) => !excluded.has(item.key));
  const candidates = fresh.length > 0 ? fresh : pool;

  const idx = params.seed
    ? stableHash(params.seed) % candidates.length
    : 0;
  return candidates[idx];
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

export interface DueReminderRule {
  id: string;
  title: string;
  difficulty: number;
  rule_type: "original" | "penalty";
  reminder_time: string;
  after_skip: boolean;
}

export interface ReminderPushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  ruleId: string;
  ruleIds: string[];
}

export function buildWebPushPayload(params: {
  rules: Pick<DueReminderRule, "id" | "title">[];
  messageText: string;
  showRuleOnLockScreen: boolean;
  deliveryDate: string;
  notificationSeq: number;
}): ReminderPushPayload {
  const ruleIds = params.rules.map((r) => r.id);
  const firstRule = params.rules[0];
  const isGrouped = params.rules.length > 1;

  let title = "Rule Book · Curl";
  if (params.showRuleOnLockScreen) {
    title = isGrouped
      ? `${truncateText(firstRule.title, 34)} + ${params.rules.length - 1} more`
      : truncateText(firstRule.title, 48);
  } else if (isGrouped) {
    title = `Rule Book · ${params.rules.length} rules waiting`;
  }

  const query = new URLSearchParams({
    focusRule: firstRule.id,
    fromReminder: "1",
  });
  if (isGrouped) {
    query.set("focusRules", ruleIds.join(","));
  }

  return {
    title,
    body: params.messageText.slice(0, 59),
    url: `/?${query.toString()}`,
    tag: `rb-${params.deliveryDate}-${params.notificationSeq}`,
    ruleId: firstRule.id,
    ruleIds,
  };
}
