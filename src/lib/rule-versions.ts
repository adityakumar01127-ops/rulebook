import type { ResolvedRule, Rule, RuleVersion } from "@/types/database";

export function resolveRuleForDate(
  rule: Rule,
  versions: RuleVersion[],
  targetDate: string
): ResolvedRule {
  const ruleVersions = versions
    .filter((v) => v.rule_id === rule.id)
    .sort((a, b) => {
      if (a.effective_from !== b.effective_from) {
        return a.effective_from > b.effective_from ? -1 : 1;
      }
      return a.created_at > b.created_at ? -1 : 1;
    });

  const activeForDate = ruleVersions.find((v) => v.effective_from <= targetDate);
  const futureVersions = ruleVersions.filter((v) => v.effective_from > targetDate);
  const pendingTomorrow = futureVersions[0] ?? null;

  return {
    rule,
    todayTitle: activeForDate?.title ?? rule.title,
    todayDifficulty: activeForDate?.difficulty ?? rule.difficulty,
    todayStatus: activeForDate?.status ?? rule.status,
    pendingTomorrow,
    versions: ruleVersions,
  };
}
