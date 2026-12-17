import type { Difficulty } from "@/types/database";

const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  1: "Very light",
  2: "Light",
  3: "Steady",
  4: "Challenging",
  5: "Heavy",
};

export function DifficultyBadge({
  difficulty,
  showLabel = false,
}: {
  difficulty: Difficulty;
  showLabel?: boolean;
}) {
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-ink)] bg-[var(--paper-inset)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ink)]"
      aria-label={`Difficulty ${difficulty} out of 5 (${DIFFICULTY_LABELS[difficulty]})`}
    >
      <span className="inline-flex items-center gap-0.5" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((dot) => (
          <span
            key={dot}
            className={`h-1.5 w-1.5 rounded-full ${
              dot <= difficulty
                ? "bg-[var(--accent-blue)]"
                : "bg-[var(--border-ink)]"
            }`}
          />
        ))}
      </span>
      <span>
        {difficulty}/5{showLabel ? ` · ${DIFFICULTY_LABELS[difficulty]}` : ""}
      </span>
    </span>
  );
}
