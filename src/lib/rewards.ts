import type { Checkin, UserRewards } from "@/types/database";

export interface PenColorOption {
  id: string;
  label: string;
  requiredKept: number;
  swatch: string;
}

export interface PaperStyleOption {
  id: string;
  label: string;
  requiredKept: number;
  description: string;
  swatch: string;
}

export interface StickerOption {
  id: string;
  label: string;
  emoji: string;
  requiredKept: number;
}

export const PEN_COLORS: PenColorOption[] = [
  { id: "classic-blue", label: "Classic Ink Blue", requiredKept: 0, swatch: "#17345c" },
  { id: "forest-ink", label: "Forest Fountain Ink", requiredKept: 10, swatch: "#1d5742" },
  { id: "sepia-ink", label: "Warm Sepia Ink", requiredKept: 10, swatch: "#5e3d28" },
  { id: "plum-ink", label: "Deep Plum Ink", requiredKept: 10, swatch: "#4d2c5e" },
];

export const PAPER_STYLES: PaperStyleOption[] = [
  {
    id: "cream-lined",
    label: "Cream Ruled",
    requiredKept: 0,
    description: "Warm notebook paper with blue lines.",
    swatch: "#fcf8ee",
  },
  {
    id: "ivory-grid",
    label: "Ivory Graph",
    requiredKept: 30,
    description: "Crisp ivory sheet with subtle grid lines.",
    swatch: "#fdfcf8",
  },
  {
    id: "kraft-warm",
    label: "Kraft Journal",
    requiredKept: 30,
    description: "Soft tan field-note paper.",
    swatch: "#f3e8d2",
  },
  {
    id: "sky-tint",
    label: "Pale Blue Ledger",
    requiredKept: 30,
    description: "Cool light-blue ledger paper.",
    swatch: "#eff5fc",
  },
];

export const STICKERS: StickerOption[] = [
  { id: "wax-seal", label: "Wax Seal", emoji: "🪷", requiredKept: 100 },
  { id: "gold-star", label: "Gold Star", emoji: "⭐", requiredKept: 100 },
  { id: "botanical-leaf", label: "Pressed Leaf", emoji: "🌿", requiredKept: 100 },
  { id: "fountain-pen", label: "Fountain Nib", emoji: "✒️", requiredKept: 100 },
  { id: "crescent-moon", label: "Quiet Moon", emoji: "🌙", requiredKept: 100 },
];

export const CURL_KEPT_PRAISE: readonly string[] = [
  "Cleanly done. Small steady pages add up.",
  "Kept with honesty—nice work today.",
  "One more promise kept to yourself.",
  "Quietly consistent. Rest easy on this one.",
  "Solid follow-through. Nothing flashy needed.",
];

export function getCurlPraiseForCheckin(ruleId: string, dateStr: string): string {
  let hash = 0;
  const seed = `${ruleId}:${dateStr}`;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return CURL_KEPT_PRAISE[hash % CURL_KEPT_PRAISE.length];
}

export function isPenUnlocked(penId: string, maxKeptEver: number): boolean {
  const opt = PEN_COLORS.find((p) => p.id === penId);
  return opt ? maxKeptEver >= opt.requiredKept : false;
}

export function isPaperUnlocked(paperId: string, maxKeptEver: number): boolean {
  const opt = PAPER_STYLES.find((p) => p.id === paperId);
  return opt ? maxKeptEver >= opt.requiredKept : false;
}

export function isStickerUnlocked(stickerId: string | null, maxKeptEver: number): boolean {
  if (!stickerId) return true;
  const opt = STICKERS.find((s) => s.id === stickerId);
  return opt ? maxKeptEver >= opt.requiredKept : false;
}

/**
 * Returns true when `(ruleId, dateStr)` is `'done'` and the most recent
 * non-skipped check-in on that same rule before `dateStr` was `'missed'`.
 * Skipped / pending_skip days neither count as misses nor reset comeback tracking.
 */
export function isComebackCheckin(
  ruleId: string,
  dateStr: string,
  allCheckins: Pick<Checkin, "rule_id" | "checkin_date" | "status">[]
): boolean {
  const current = allCheckins.find(
    (c) => c.rule_id === ruleId && c.checkin_date === dateStr
  );
  if (!current || current.status !== "done") return false;

  const priorNonSkipped = allCheckins
    .filter(
      (c) =>
        c.rule_id === ruleId &&
        c.checkin_date < dateStr &&
        c.status !== "skipped" &&
        c.status !== "pending_skip"
    )
    .sort((a, b) => (a.checkin_date > b.checkin_date ? -1 : 1));

  return priorNonSkipped.length > 0 && priorNonSkipped[0].status === "missed";
}

export function getDefaultRewards(userId: string): UserRewards {
  return {
    user_id: userId,
    relief_tokens: 0,
    highest_kept_milestone: 0,
    max_kept_ever: 0,
    selected_pen_color: "classic-blue",
    selected_paper_style: "cream-lined",
    selected_sticker: null,
    updated_at: new Date(0).toISOString(),
  };
}
