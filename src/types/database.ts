export type Difficulty = 1 | 2 | 3 | 4 | 5;

export type CheckinStatus = "done" | "missed" | "skipped" | "pending_skip";

export type SkipVerdict =
  | "approved"
  | "declined"
  | "pending"
  | "overridden"
  | "danger_approved";

export type RuleType = "original" | "penalty";

export type RuleLifecycleStatus = "active" | "paused" | "retired" | "completed";

export type OwedRuleStatus =
  | "open"
  | "fulfilled"
  | "dismissed"
  | "token_relieved";

export type DismissSource =
  | "user"
  | "corrected_done"
  | "skip_approved"
  | "pending_skip"
  | "safety_stop";

export interface Rule {
  id: string;
  user_id: string;
  title: string;
  difficulty: Difficulty;
  is_active: boolean;
  status: RuleLifecycleStatus;
  rule_type: RuleType;
  penalty_target_days: number | null;
  penalty_completed_at: string | null;
  penalty_review_due_date: string | null;
  paused_at: string | null;
  retired_at: string | null;
  retire_reason: string | null;
  stopped_for_safety: boolean;
  reminder_enabled?: boolean;
  reminder_time?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RuleVersion {
  id: string;
  user_id: string;
  rule_id: string;
  title: string;
  difficulty: Difficulty;
  status: RuleLifecycleStatus;
  effective_from: string; // YYYY-MM-DD
  change_reason: string | null;
  created_at: string;
}

export interface ResolvedRule {
  rule: Rule;
  todayTitle: string;
  todayDifficulty: Difficulty;
  todayStatus: RuleLifecycleStatus;
  pendingTomorrow: RuleVersion | null;
  versions: RuleVersion[];
}

export interface Checkin {
  id: string;
  user_id: string;
  rule_id: string;
  checkin_date: string; // YYYY-MM-DD
  status: CheckinStatus;
  note: string | null;
  skip_reason: string | null;
  skip_category: string | null;
  skip_verdict: SkipVerdict | null;
  skip_reply: string | null;
  declined_seen_at: string | null;
  is_honest_override: boolean;
  override_note: string | null;
  rule_title_snapshot: string | null;
  rule_difficulty_snapshot: Difficulty | null;
  created_at: string;
  updated_at: string;
}

export interface OwedRule {
  id: string;
  user_id: string;
  source_rule_id: string;
  checkin_id: string;
  difficulty: Difficulty;
  status: OwedRuleStatus;
  fulfilled_by_rule_id: string | null;
  dismiss_source: DismissSource | null;
  dismiss_reason: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface UserRewards {
  user_id: string;
  relief_tokens: number;
  highest_kept_milestone: number;
  max_kept_ever: number;
  selected_pen_color: string;
  selected_paper_style: string;
  selected_sticker: string | null;
  updated_at: string;
}

export interface ChatMessage {
  id: string;
  user_id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
}

export type DayOutcome = "kept" | "missed" | "mixed" | "skipped" | "blank";

export type ReminderTone = "gentle" | "challenge";

export interface ReminderSettings {
  user_id: string;
  enabled: boolean;
  tone: ReminderTone;
  show_rule_on_lock_screen: boolean;
  quiet_hours_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
  timezone: string;
  updated_at: string;
}

export interface PushSubscriptionRecord {
  id: string;
  user_id: string;
  endpoint: string;
  user_agent: string | null;
  is_active: boolean;
  last_error: string | null;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReminderDelivery {
  id: string;
  user_id: string;
  delivery_date: string;
  notification_seq: number;
  rule_ids: string[];
  tone: ReminderTone;
  message_key: string;
  message_text: string;
  sent_at: string;
}
