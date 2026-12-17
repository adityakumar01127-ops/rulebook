import type { Checkin, Rule } from "@/types/database";

export function countKeptDaysForRule(
  ruleId: string,
  checkins: Pick<Checkin, "rule_id" | "status">[]
): number {
  let count = 0;
  for (const c of checkins) {
    if (c.rule_id === ruleId && c.status === "done") count += 1;
  }
  return count;
}

export function isPenaltyReviewDue(
  rule: Pick<Rule, "rule_type" | "status" | "penalty_review_due_date" | "penalty_target_days">,
  today: string,
  keptCount: number
): boolean {
  if (rule.rule_type !== "penalty" || rule.status !== "active") return false;
  const target = rule.penalty_target_days ?? 5;
  if (keptCount >= target) return false;
  if (!rule.penalty_review_due_date) return false;
  return today >= rule.penalty_review_due_date;
}
