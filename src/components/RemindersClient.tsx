"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  AlertCircle,
  Bell,
  BellOff,
  Check,
  Clock,
  Eye,
  EyeOff,
  MoonStar,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from "lucide-react";
import { getBrowserTimeZone } from "@/lib/date";
import { resolveRuleForDate } from "@/lib/rule-versions";
import {
  buildWebPushPayload,
  CHALLENGE_REMINDER_MESSAGES,
  GENTLE_REMINDER_MESSAGES,
  isSensitiveHealthRule,
  resolveEffectiveReminderTone,
} from "@/lib/reminders";
import { DifficultyBadge } from "@/components/DifficultyBadge";
import { revalidateNotebookPages } from "@/app/actions";
import type {
  ReminderDelivery,
  ReminderSettings,
  ReminderTone,
  Rule,
  RuleVersion,
} from "@/types/database";

interface RemindersClientProps {
  initialToday: string;
  initialSettings: ReminderSettings;
  initialRules: Rule[];
  initialRuleVersions: RuleVersion[];
  initialSubscriptionCount: number;
  initialDeliveries: ReminderDelivery[];
  vapidPublicKey: string;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

const emptySubscribe = () => () => {};

function readBrowserPushPermission(): NotificationPermission | "unsupported" {
  if (
    typeof window === "undefined" ||
    !("Notification" in window) ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window)
  ) {
    return "unsupported";
  }
  return Notification.permission;
}

export function RemindersClient({
  initialToday,
  initialSettings,
  initialRules,
  initialRuleVersions,
  initialSubscriptionCount,
  initialDeliveries,
  vapidPublicKey,
}: RemindersClientProps) {
  const [settings, setSettings] = useState<ReminderSettings>(initialSettings);
  const [rules, setRules] = useState<Rule[]>(initialRules);
  const [subscriptionCount, setSubscriptionCount] = useState(
    initialSubscriptionCount
  );
  const [browserSubActive, setBrowserSubActive] = useState(false);
  const detectedPermission = useSyncExternalStore(
    emptySubscribe,
    readBrowserPushPermission,
    () => "default" as const
  );
  const [permissionOverride, setPermissionOverride] = useState<
    NotificationPermission | "unsupported" | null
  >(null);
  const permissionState = permissionOverride ?? detectedPermission;

  const [ruleTimeDrafts, setRuleTimeDrafts] = useState<Record<string, string>>(
    () => {
      const drafts: Record<string, string> = {};
      for (const r of initialRules) {
        drafts[r.id] = r.reminder_time || "20:00";
      }
      return drafts;
    }
  );

  const [savingSettings, setSavingSettings] = useState(false);
  const [busyPush, setBusyPush] = useState(false);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);
  const [sendingTest, setSendingTest] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const browserTz = useMemo(() => getBrowserTimeZone(), []);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window)
    ) {
      return;
    }

    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => {
        setBrowserSubActive(Boolean(sub));
      })
      .catch(() => {
        setBrowserSubActive(false);
      });
  }, []);

  const activeRules = useMemo(() => {
    return rules
      .map((r) => resolveRuleForDate(r, initialRuleVersions, initialToday))
      .filter((resolved) => resolved.todayStatus === "active");
  }, [rules, initialRuleVersions, initialToday]);

  const distinctReminderTimes = useMemo(() => {
    const times = new Set<string>();
    for (const { rule } of activeRules) {
      if (rule.reminder_enabled && rule.reminder_time) {
        times.add(rule.reminder_time);
      }
    }
    return times.size;
  }, [activeRules]);

  const sampleRule = activeRules[0];
  const sampleEffectiveTone = resolveEffectiveReminderTone({
    preferredTone: settings.tone,
    anyAfterSkip: false,
    ruleTitles: sampleRule ? [sampleRule.todayTitle] : [],
  });
  const sampleMessage =
    sampleEffectiveTone === "challenge"
      ? CHALLENGE_REMINDER_MESSAGES[0].text
      : GENTLE_REMINDER_MESSAGES[0].text;
  const lockScreenPreview = buildWebPushPayload({
    rules: [
      {
        id: sampleRule?.rule.id ?? "sample",
        title: sampleRule?.todayTitle ?? "Read 5 pages",
      },
    ],
    messageText: sampleMessage,
    showRuleOnLockScreen: settings.show_rule_on_lock_screen,
    deliveryDate: initialToday,
    notificationSeq: 1,
  });

  async function saveGlobalSettings(next: ReminderSettings) {
    setSavingSettings(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const res = await fetch("/api/reminders/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: next.enabled,
          tone: next.tone,
          showRuleOnLockScreen: next.show_rule_on_lock_screen,
          quietHoursEnabled: next.quiet_hours_enabled,
          quietStart: next.quiet_start,
          quietEnd: next.quiet_end,
          timezone: getBrowserTimeZone(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.settings) {
        setErrorMsg(data?.error || "Could not update reminder settings.");
        return false;
      }
      setSettings(data.settings as ReminderSettings);
      await revalidateNotebookPages();
      return true;
    } catch {
      setErrorMsg("Network error while saving reminder settings.");
      return false;
    } finally {
      setSavingSettings(false);
    }
  }

  async function enablePushOnThisBrowser(): Promise<boolean> {
    if (
      typeof window === "undefined" ||
      !("Notification" in window) ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window)
    ) {
      setErrorMsg(
        "Web Push is not supported in this browser context. On iPhone/iPad, add Rule Book to your Home Screen first."
      );
      return false;
    }
    if (!vapidPublicKey) {
      setErrorMsg(
        "Web Push keys are not configured yet (NEXT_PUBLIC_VAPID_PUBLIC_KEY)."
      );
      return false;
    }

    setBusyPush(true);
    setErrorMsg(null);
    try {
      const perm = await Notification.requestPermission();
      setPermissionOverride(perm);
      if (perm !== "granted") {
        setErrorMsg(
          "Notification permission was not granted. You can keep reminders off anytime."
        );
        return false;
      }

      const registration = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
      });
      await navigator.serviceWorker.ready;

      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        const keyBytes = urlBase64ToUint8Array(vapidPublicKey);
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes as BufferSource,
        });
      }

      const res = await fetch("/api/reminders/subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: subscription.toJSON() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not register this device for push.");
        return false;
      }

      setBrowserSubActive(true);
      setSubscriptionCount((c) => Math.max(1, c));
      return true;
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Could not enable browser push notifications."
      );
      return false;
    } finally {
      setBusyPush(false);
    }
  }

  async function disablePushOnThisBrowser() {
    setBusyPush(true);
    setErrorMsg(null);
    try {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await fetch("/api/reminders/subscription", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: sub.endpoint }),
          });
          await sub.unsubscribe();
        }
      }
      setBrowserSubActive(false);
      setSubscriptionCount((c) => Math.max(0, c - 1));
      setStatusNotice("Removed Web Push subscription from this browser.");
    } catch {
      setErrorMsg("Could not remove push subscription.");
    } finally {
      setBusyPush(false);
    }
  }

  async function handleToggleGlobalReminders() {
    const turningOn = !settings.enabled;
    if (turningOn) {
      const okSub = browserSubActive || (await enablePushOnThisBrowser());
      if (!okSub && subscriptionCount === 0) {
        return;
      }
    }
    const next = { ...settings, enabled: turningOn, timezone: browserTz };
    const saved = await saveGlobalSettings(next);
    if (saved) {
      setStatusNotice(
        turningOn
          ? "Curl reminders turned on. Choose times for specific rules below."
          : "All Curl reminders turned off."
      );
    }
  }

  async function handleToneChange(nextTone: ReminderTone) {
    const next = { ...settings, tone: nextTone };
    const saved = await saveGlobalSettings(next);
    if (saved) {
      setStatusNotice(
        nextTone === "challenge"
          ? "Tone set to Challenge me (Gentle still applies after skips and health/food/sleep/exercise rules)."
          : "Tone set to Gentle."
      );
    }
  }

  async function handleSaveRuleReminder(
    ruleId: string,
    enabled: boolean,
    reminderTime: string
  ) {
    setBusyRuleId(ruleId);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const res = await fetch("/api/rules/reminder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleId,
          enabled,
          reminderTime,
          timezone: getBrowserTimeZone(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.rule) {
        setErrorMsg(data?.error || "Could not update rule reminder.");
        return;
      }
      const updated = data.rule as Rule;
      setRules((prev) => prev.map((r) => (r.id === ruleId ? updated : r)));
      setRuleTimeDrafts((prev) => ({
        ...prev,
        [ruleId]: updated.reminder_time || reminderTime,
      }));
      await revalidateNotebookPages();
      setStatusNotice(
        enabled
          ? `Reminder set for ${updated.reminder_time} (${getBrowserTimeZone()}).`
          : "Rule reminder turned off."
      );
    } catch {
      setErrorMsg("Network error while saving rule reminder.");
    } finally {
      setBusyRuleId(null);
    }
  }

  async function handleSendTestPush() {
    setSendingTest(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const res = await fetch("/api/reminders/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timezone: getBrowserTimeZone() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Could not send test push notification.");
        return;
      }
      setStatusNotice(
        `Sent test notification ("${data.previewTitle}" — "${data.previewBody}").`
      );
    } catch {
      setErrorMsg("Network error while sending test push.");
    } finally {
      setSendingTest(false);
    }
  }

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-hand text-3xl font-bold text-[var(--ink)] flex items-center gap-2">
            <Bell className="h-6 w-6 text-[var(--accent-blue)]" aria-hidden="true" />
            <span>Curl Reminders</span>
          </h1>
          <span className="rounded-full border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-2.5 py-1 text-xs font-semibold text-[var(--ink-muted)]">
            {settings.enabled ? "On" : "Off by default"}
          </span>
        </div>
        <p className="text-xs text-[var(--ink-muted)] leading-relaxed">
          Optional Web Push nudges in <strong>{browserTz}</strong>. Sent only
          for active, unchecked-in rules—max 1 per rule and 3 notifications a day.
        </p>
      </header>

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
          className="rounded-xl border border-[var(--accent-blue)]/35 bg-[var(--accent-blue-soft)] px-3.5 py-2.5 text-sm text-[var(--ink)]"
        >
          {statusNotice}
        </div>
      )}

      {/* Global Switch + Device Subscription */}
      <section className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-hand text-2xl font-bold text-[var(--ink)]">
              Web Push Reminders
            </h2>
            <p className="text-xs text-[var(--ink-muted)]">
              {settings.enabled
                ? "Curl will send scheduled nudges when rules wait unchecked."
                : "Completely quiet until you choose to turn reminders on."}
            </p>
          </div>
          <button
            type="button"
            disabled={savingSettings || busyPush}
            onClick={handleToggleGlobalReminders}
            aria-pressed={settings.enabled}
            className={`ink-focus min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
              settings.enabled
                ? "bg-[var(--kept)] text-white"
                : "border border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink)] hover:bg-[var(--accent-blue-soft)]"
            }`}
          >
            {settings.enabled ? (
              <>
                <Bell className="h-4 w-4" aria-hidden="true" />
                <span>Turned On</span>
              </>
            ) : (
              <>
                <BellOff className="h-4 w-4" aria-hidden="true" />
                <span>Turn On</span>
              </>
            )}
          </button>
        </div>

        <div className="rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
            <Smartphone className="h-4 w-4 text-[var(--accent-blue)] shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold text-[var(--ink)]">
                {browserSubActive
                  ? "This browser is subscribed"
                  : permissionState === "denied"
                  ? "Browser notifications blocked in site settings"
                  : "This browser is not subscribed yet"}
              </p>
              <p className="text-[11px] text-[var(--ink-faint)]">
                Active devices linked: {subscriptionCount}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {browserSubActive ? (
              <>
                <button
                  type="button"
                  disabled={sendingTest || busyPush}
                  onClick={handleSendTestPush}
                  className="ink-focus min-h-[40px] inline-flex items-center gap-1 rounded-xl border border-[var(--accent-blue)]/40 bg-[var(--accent-blue-soft)] px-3 text-xs font-semibold text-[var(--accent-blue)] cursor-pointer disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{sendingTest ? "Sending..." : "Test push"}</span>
                </button>
                <button
                  type="button"
                  disabled={busyPush}
                  onClick={disablePushOnThisBrowser}
                  className="ink-focus min-h-[40px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-3 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--missed)] cursor-pointer disabled:opacity-50"
                >
                  Disconnect
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busyPush || permissionState === "unsupported"}
                onClick={enablePushOnThisBrowser}
                className="ink-focus min-h-[40px] rounded-xl bg-[var(--accent-blue)] px-3 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
              >
                {busyPush ? "Enabling..." : "Connect this browser"}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Tone Choice */}
      <section className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-3">
        <div className="space-y-1">
          <h2 className="font-hand text-2xl font-bold text-[var(--ink)] flex items-center gap-1.5">
            <Sparkles className="h-5 w-5 text-[var(--accent-blue)]" aria-hidden="true" />
            <span>Reminder Tone</span>
          </h2>
          <p className="text-xs text-[var(--ink-muted)]">
            Every nudge stays under 60 characters, never insults or compares,
            and avoids repeating on consecutive days.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={savingSettings}
            onClick={() => handleToneChange("gentle")}
            aria-pressed={settings.tone === "gentle"}
            className={`ink-focus min-h-[56px] rounded-xl border p-3 text-left transition-colors cursor-pointer ${
              settings.tone === "gentle"
                ? "border-[var(--kept)] bg-[var(--kept-soft)] text-[var(--ink)]"
                : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink-muted)]"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-[var(--ink)]">
                Gentle (Default)
              </span>
              {settings.tone === "gentle" && (
                <Check className="h-4 w-4 text-[var(--kept)]" aria-hidden="true" />
              )}
            </div>
            <p className="text-xs text-[var(--ink-muted)] mt-1">
              &ldquo;One small step is enough to start.&rdquo;
            </p>
          </button>

          <button
            type="button"
            disabled={savingSettings}
            onClick={() => handleToneChange("challenge")}
            aria-pressed={settings.tone === "challenge"}
            className={`ink-focus min-h-[56px] rounded-xl border p-3 text-left transition-colors cursor-pointer ${
              settings.tone === "challenge"
                ? "border-[var(--accent-blue)] bg-[var(--accent-blue-soft)] text-[var(--ink)]"
                : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink-muted)]"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-[var(--ink)]">
                Challenge me (Opt-in)
              </span>
              {settings.tone === "challenge" && (
                <Check className="h-4 w-4 text-[var(--accent-blue)]" aria-hidden="true" />
              )}
            </div>
            <p className="text-xs text-[var(--ink-muted)] mt-1">
              &ldquo;You wrote it. Can you keep your word today?&rdquo;
            </p>
          </button>
        </div>

        <p className="text-[11px] text-[var(--ink-faint)] flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--kept)]" aria-hidden="true" />
          <span>
            Safety rule: after a skip, or for food, exercise, sleep, and health
            rules, Curl uses Gentle automatically.
          </span>
        </p>
      </section>

      {/* Lock Screen Privacy & Quiet Hours */}
      <section className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-4">
        <h2 className="font-hand text-2xl font-bold text-[var(--ink)]">
          Privacy &amp; Quiet Hours
        </h2>

        {/* Lock screen text toggle */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-[var(--ink)]">
                Show rule text on lock screen
              </p>
              <p className="text-xs text-[var(--ink-muted)]">
                Off by default so your private rules stay discreet until tapped.
              </p>
            </div>
            <button
              type="button"
              disabled={savingSettings}
              aria-pressed={settings.show_rule_on_lock_screen}
              onClick={() =>
                saveGlobalSettings({
                  ...settings,
                  show_rule_on_lock_screen: !settings.show_rule_on_lock_screen,
                })
              }
              className={`ink-focus min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                settings.show_rule_on_lock_screen
                  ? "border-[var(--accent-blue)] bg-[var(--accent-blue-soft)] text-[var(--accent-blue)]"
                  : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink-muted)]"
              }`}
            >
              {settings.show_rule_on_lock_screen ? (
                <>
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  <span>Shown</span>
                </>
              ) : (
                <>
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                  <span>Hidden</span>
                </>
              )}
            </button>
          </div>

          <div className="rounded-xl border border-dashed border-[var(--border-ink)] bg-[var(--paper-bg)] p-3">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--ink-faint)]">
              Lock screen preview
            </p>
            <p className="text-xs font-bold text-[var(--ink)] mt-1">
              {lockScreenPreview.title}
            </p>
            <p className="text-xs text-[var(--ink-muted)]">
              {lockScreenPreview.body}
            </p>
          </div>
        </div>

        {/* Quiet hours */}
        <div className="border-t border-[var(--rule-line)] pt-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <MoonStar className="h-4 w-4 text-[var(--accent-blue)]" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-[var(--ink)]">
                  Quiet hours
                </p>
                <p className="text-xs text-[var(--ink-muted)]">
                  Never send push notifications during rest hours.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={savingSettings}
              aria-pressed={settings.quiet_hours_enabled}
              onClick={() =>
                saveGlobalSettings({
                  ...settings,
                  quiet_hours_enabled: !settings.quiet_hours_enabled,
                })
              }
              className={`ink-focus min-h-[44px] rounded-xl border px-3 text-xs font-semibold cursor-pointer ${
                settings.quiet_hours_enabled
                  ? "border-[var(--accent-blue)] bg-[var(--accent-blue-soft)] text-[var(--accent-blue)]"
                  : "border-[var(--border-ink)] bg-[var(--paper-bg)] text-[var(--ink-muted)]"
              }`}
            >
              {settings.quiet_hours_enabled ? "Quiet hours On" : "Off"}
            </button>
          </div>

          {settings.quiet_hours_enabled && (
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[var(--ink-muted)]">
                  From
                </span>
                <input
                  type="time"
                  value={settings.quiet_start}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, quiet_start: e.target.value }))
                  }
                  onBlur={() => saveGlobalSettings(settings)}
                  className="ink-focus w-full min-h-[44px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3 text-sm text-[var(--ink)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[var(--ink-muted)]">
                  Until
                </span>
                <input
                  type="time"
                  value={settings.quiet_end}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, quiet_end: e.target.value }))
                  }
                  onBlur={() => saveGlobalSettings(settings)}
                  className="ink-focus w-full min-h-[44px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3 text-sm text-[var(--ink)]"
                />
              </label>
            </div>
          )}
        </div>
      </section>

      {/* Per-rule schedule */}
      <section className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-hand text-2xl font-bold text-[var(--ink)] flex items-center gap-1.5">
            <Clock className="h-5 w-5 text-[var(--accent-blue)]" aria-hidden="true" />
            <span>Schedule Per Active Rule</span>
          </h2>
          <span className="text-xs text-[var(--ink-faint)]">
            {browserTz}
          </span>
        </div>

        {distinctReminderTimes > 3 && (
          <p className="rounded-xl bg-[var(--mixed-soft)] px-3 py-2 text-xs text-[var(--ink)]">
            You have {distinctReminderTimes} reminder times set. Rule Book sends
            at most 3 notifications a day and groups rules scheduled together.
          </p>
        )}

        {activeRules.length === 0 ? (
          <p className="text-xs text-[var(--ink-muted)]">
            No active rules right now. Paused, retired, and completed rules
            never send reminders.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {activeRules.map(({ rule, todayTitle, todayDifficulty }) => {
              const isBusy = busyRuleId === rule.id;
              const isPenalty = rule.rule_type === "penalty";
              const isSensitive = isSensitiveHealthRule(todayTitle);
              const draftTime = ruleTimeDrafts[rule.id] || rule.reminder_time || "20:00";

              return (
                <li
                  key={rule.id}
                  className={`rounded-xl border p-3 space-y-2.5 ${
                    isPenalty
                      ? "border-[var(--mixed)]/45 bg-[var(--mixed-soft)]/25"
                      : "border-[var(--border-ink)] bg-[var(--paper-bg)]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-[var(--ink)]">
                        {todayTitle}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full border border-[var(--border-ink)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-muted)]">
                          {isPenalty ? "Penalty" : "Original"}
                        </span>
                        <DifficultyBadge difficulty={todayDifficulty} />
                        {isSensitive && (
                          <span className="rounded-full bg-[var(--kept-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--kept)]">
                            Gentle only
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="time"
                      aria-label={`Reminder time for ${todayTitle}`}
                      value={draftTime}
                      onChange={(e) =>
                        setRuleTimeDrafts((prev) => ({
                          ...prev,
                          [rule.id]: e.target.value,
                        }))
                      }
                      className="ink-focus min-h-[44px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-3 text-sm text-[var(--ink)]"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        handleSaveRuleReminder(rule.id, true, draftTime)
                      }
                      className={`ink-focus min-h-[44px] rounded-xl px-3.5 text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                        rule.reminder_enabled
                          ? "bg-[var(--accent-blue)] text-white"
                          : "border border-[var(--accent-blue)]/40 bg-[var(--accent-blue-soft)] text-[var(--accent-blue)]"
                      }`}
                    >
                      {rule.reminder_enabled ? "Save time" : "Enable reminder"}
                    </button>
                    {rule.reminder_enabled && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleSaveRuleReminder(rule.id, false, draftTime)
                        }
                        className="ink-focus min-h-[44px] rounded-xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] px-3 text-xs font-semibold text-[var(--ink-muted)] hover:text-[var(--missed)] cursor-pointer disabled:opacity-50"
                      >
                        Off
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Recent Deliveries */}
      {initialDeliveries.length > 0 && (
        <section className="rounded-2xl border border-[var(--border-ink)] bg-[var(--paper-elevated)] p-4 shadow-xs space-y-2.5">
          <h2 className="font-hand text-2xl font-bold text-[var(--ink)]">
            Recent Reminders Sent
          </h2>
          <ul className="space-y-2">
            {initialDeliveries.map((d) => (
              <li
                key={d.id}
                className="rounded-xl border border-[var(--border-ink)] bg-[var(--paper-bg)] px-3 py-2 text-xs space-y-0.5"
              >
                <div className="flex items-center justify-between text-[var(--ink-faint)]">
                  <span>
                    {d.delivery_date} · #{d.notification_seq} · {d.tone}
                  </span>
                  <span>
                    {d.rule_ids.length}{" "}
                    {d.rule_ids.length === 1 ? "rule" : "rules"}
                  </span>
                </div>
                <p className="font-semibold text-[var(--ink)]">
                  &ldquo;{d.message_text}&rdquo;
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
