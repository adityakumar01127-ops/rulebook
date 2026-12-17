"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import { getBrowserTimeZone } from "@/lib/date";
import type { ChatMessage } from "@/types/database";

const MAX_MESSAGE_LENGTH = 500;

const STARTER_PROMPTS = [
  "Help me finish one rule today",
  "Compare difficulty 1–5 for a new rule",
  "Rules are piling up — suggest gentler ones",
] as const;

interface CurlChatClientProps {
  initialMessages: ChatMessage[];
  initialPrompt?: string;
}

export function CurlChatClient({
  initialMessages,
  initialPrompt = "",
}: CurlChatClientProps) {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [input, setInput] = useState(initialPrompt.slice(0, MAX_MESSAGE_LENGTH));
  const [sending, setSending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      setErrorMsg(
        `Please keep your message under ${MAX_MESSAGE_LENGTH} characters.`
      );
      return;
    }

    setErrorMsg(null);
    setSending(true);

    try {
      const res = await fetch("/api/curl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: trimmed,
          timezone: getBrowserTimeZone(),
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setErrorMsg(
          data.error || "Curl couldn't respond right now. Please try again."
        );
        return;
      }

      setMessages((prev) => [
        ...prev,
        data.userMessage as ChatMessage,
        data.assistantMessage as ChatMessage,
      ]);
      setInput("");
    } catch {
      setErrorMsg("Network error while reaching Curl. Please try again.");
    } finally {
      setSending(false);
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await sendMessage(input);
  }

  async function handleClear() {
    if (clearing || messages.length === 0) return;
    setClearing(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/curl", { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data.error || "Could not clear chat.");
        return;
      }
      setMessages([]);
    } catch {
      setErrorMsg("Network error while clearing chat.");
    } finally {
      setClearing(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-faint)]">
            Here only when you ask
          </p>
          <h1 className="font-hand text-4xl font-bold text-[var(--ink)] leading-none mt-0.5 flex items-center gap-2">
            <span>Curl</span>
            <Sparkles
              className="h-6 w-6 text-[var(--accent-blue)]"
              aria-hidden="true"
            />
          </h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            Kind, brief help to finish a rule, weigh difficulty, or keep things
            gentle on your sleep and health.
          </p>
        </div>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={handleClear}
            disabled={clearing}
            aria-label="Clear Curl conversation"
            className="ink-focus min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-3 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--missed)] cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span>Clear</span>
          </button>
        )}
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

      {/* Conversation thread */}
      <section
        aria-label="Curl conversation"
        className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs min-h-[260px] flex flex-col justify-between gap-4"
      >
        {messages.length === 0 ? (
          <div className="my-auto py-4 space-y-4 text-center">
            <div className="space-y-1">
              <p className="font-hand text-2xl font-bold text-[var(--ink)]">
                What&apos;s on your page today?
              </p>
              <p className="text-xs text-[var(--ink-muted)] max-w-xs mx-auto">
                Curl never suggests punishment. Ask for a small next step or a
                gentler version of a heavy rule.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => setInput(prompt)}
                  className="ink-focus min-h-[44px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--accent-blue-soft)] cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ul className="space-y-3">
            {messages.map((msg) => {
              const isUser = msg.role === "user";
              return (
                <li
                  key={msg.id}
                  className={`flex ${isUser ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                      isUser
                        ? "bg-[var(--accent-blue)] text-white rounded-br-xs"
                        : "border border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)] rounded-bl-xs"
                    }`}
                  >
                    {!isUser && (
                      <p className="font-hand text-lg font-bold text-[var(--accent-blue)] leading-none mb-1">
                        Curl
                      </p>
                    )}
                    <p>{msg.content}</p>
                  </div>
                </li>
              );
            })}
            {sending && (
              <li className="flex justify-start">
                <div className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3.5 py-2.5 text-sm text-[var(--ink-muted)]">
                  Curl is thinking...
                </div>
              </li>
            )}
          </ul>
        )}
        <div ref={endRef} />
      </section>

      {/* Composer */}
      <form onSubmit={handleSubmit} className="space-y-2">
        <label htmlFor="curl-input" className="sr-only">
          Message Curl
        </label>
        <textarea
          id="curl-input"
          rows={3}
          maxLength={MAX_MESSAGE_LENGTH}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Curl how to finish a rule, compare difficulty, or lighten the load..."
          className="ink-focus w-full rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-3.5 text-base text-[var(--ink)] placeholder:text-[var(--ink-faint)] resize-none"
        />
        <div className="flex items-center justify-between gap-2">
          <span
            className={`text-xs font-medium ${
              input.length >= MAX_MESSAGE_LENGTH
                ? "text-[var(--missed)]"
                : "text-[var(--ink-faint)]"
            }`}
          >
            {input.length}/{MAX_MESSAGE_LENGTH} · Recent 12 messages shared
          </span>
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="ink-focus min-h-[48px] shrink-0 whitespace-nowrap inline-flex items-center gap-2 rounded-xl bg-[var(--accent-blue)] px-5 text-sm font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>{sending ? "Sending..." : "Ask Curl"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
