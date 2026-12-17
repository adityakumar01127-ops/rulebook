import { GoogleGenAI } from "@google/genai";
import { getGeminiServerConfig } from "@/lib/env";

export type SkipEvaluationResult =
  | {
      outcome: "approved";
      reply: string;
      category: string;
    }
  | {
      outcome: "declined";
      reply: string;
      category: string;
    }
  | {
      outcome: "danger";
      reply: string;
      category: string;
    }
  | {
      outcome: "unavailable";
      reason: "missing_key" | "quota" | "error";
    };

const DANGER_PATTERNS = [
  /\bsuicid(e|al)\b/i,
  /\bkill\s+(my|him|her|them)?self\b/i,
  /\bhurt\s+myself\b/i,
  /\bself[- ]?harm\b/i,
  /\bend\s+my\s+life\b/i,
  /\bdon'?t\s+want\s+to\s+(live|be\s+here)\b/i,
  /\bunsafe\s+at\s+home\b/i,
  /\bdomestic\s+(abuse|violence)\b/i,
  /\bbeing\s+abused\b/i,
  /\bmedical\s+emergency\b/i,
  /\bpanic\s+attack\b/i,
  /\bsevere\s+distress\b/i,
];

function isDangerReason(reason: string): boolean {
  return DANGER_PATTERNS.some((re) => re.test(reason));
}

function isQuotaOrRateError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { status?: number; code?: number | string; message?: string };
  if (anyErr.status === 429 || anyErr.code === 429) return true;
  const msg = String(anyErr.message ?? "").toLowerCase();
  return (
    msg.includes("quota") ||
    msg.includes("resource_exhausted") ||
    msg.includes("rate limit") ||
    msg.includes("429")
  );
}

const SKIP_EVAL_SCHEMA = {
  type: "object",
  properties: {
    decision: {
      type: "string",
      enum: ["approve", "decline", "danger"],
      description:
        "danger if the reason suggests danger, self-harm, abuse, or serious distress; approve for unavoidable situations (illness, emergencies, family crises, events outside user's control); decline for low-effort or avoidable reasons like 'didn't feel like it'.",
    },
    reply: {
      type: "string",
      description:
        "Kind, calm, brief 1-3 sentence response addressed to the user.",
    },
    category: {
      type: "string",
      description:
        "Short 1-3 word lowercase category label for reflection, e.g. 'illness', 'family crisis', 'work emergency', 'low motivation', 'fatigue', 'safety / distress'.",
    },
  },
  required: ["decision", "reply", "category"],
};

export async function evaluateSkipWithCurl(params: {
  ruleTitle: string;
  difficulty: number;
  checkinDate: string;
  reason: string;
  isPastAppeal: boolean;
}): Promise<SkipEvaluationResult> {
  if (isDangerReason(params.reason)) {
    return {
      outcome: "danger",
      category: "safety / distress",
      reply:
        "Your safety and well-being matter far more than any rule. I've approved this skip with no penalty—please reach out to someone you trust or one of the support lines below right now.",
    };
  }

  let geminiConfig: { apiKey: string; model: string };
  try {
    geminiConfig = getGeminiServerConfig();
  } catch {
    return { outcome: "unavailable", reason: "missing_key" };
  }

  const systemInstruction = [
    "You are Curl inside the user's personal Rule Book notebook.",
    "Evaluate a user's 'Skip with reason' request.",
    "Rules:",
    "1. NEVER ask for proof or private details.",
    "2. If the reason suggests danger, self-harm, abuse, medical crisis, or serious emotional distress, IMMEDIATELY return decision='danger', skip any debate, and write a warm, brief supportive message.",
    "3. Return decision='approve' for unavoidable situations such as illness, injury, caregiving/family crises, emergencies, severe exhaustion/sleep debt, or events outside the user's control.",
    "4. Return decision='decline' for avoidable/vague reasons like 'I didn't feel like it', 'felt lazy', or 'forgot because I scrolled', and respond kindly and briefly—never shaming or punishing—inviting them to add context if needed or choose honestly.",
    "5. Keep reply 1-3 short sentences and category to 1-3 lowercase words.",
  ].join("\n");

  const prompt = [
    `Rule: "${params.ruleTitle}" (difficulty ${params.difficulty}/5)`,
    `Date: ${params.checkinDate} (${params.isPastAppeal ? "past miss appeal" : "today"})`,
    `User's reason: "${params.reason}"`,
  ].join("\n");

  try {
    const ai = new GoogleGenAI({ apiKey: geminiConfig.apiKey });
    const interaction = await ai.interactions.create({
      model: geminiConfig.model,
      system_instruction: systemInstruction,
      input: prompt,
      store: false,
      generation_config: {
        thinking_level: "low",
        max_output_tokens: 700,
      },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: SKIP_EVAL_SCHEMA,
      },
    });

    const rawText = (interaction.output_text ?? "").trim();
    if (!rawText) {
      return { outcome: "unavailable", reason: "error" };
    }

    const parsed = JSON.parse(rawText) as {
      decision?: string;
      reply?: string;
      category?: string;
    };

    const reply =
      typeof parsed.reply === "string" && parsed.reply.trim()
        ? parsed.reply.trim().slice(0, 750)
        : "Thank you for checking in honestly.";
    const category =
      typeof parsed.category === "string" && parsed.category.trim()
        ? parsed.category.trim().toLowerCase().slice(0, 60)
        : "general";

    if (parsed.decision === "danger") {
      return { outcome: "danger", reply, category };
    }
    if (parsed.decision === "approve") {
      return { outcome: "approved", reply, category };
    }
    if (parsed.decision === "decline") {
      return { outcome: "declined", reply, category };
    }

    return { outcome: "unavailable", reason: "error" };
  } catch (err) {
    if (isQuotaOrRateError(err)) {
      return { outcome: "unavailable", reason: "quota" };
    }
    return { outcome: "unavailable", reason: "error" };
  }
}
