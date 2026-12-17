import * as webpush from "web-push";
import { getWebPushConfig } from "@/lib/env";
import type { ReminderPushPayload } from "@/lib/reminders";

export interface ActivePushSubscription {
  id?: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushSendResult {
  sentCount: number;
  failedCount: number;
  expiredEndpoints: { endpoint: string; error: string }[];
  errors: string[];
}

export async function sendWebPushToSubscriptions(params: {
  subscriptions: ActivePushSubscription[];
  payload: ReminderPushPayload;
}): Promise<PushSendResult> {
  const { publicKey, privateKey, subject } = getWebPushConfig();

  webpush.setVapidDetails(subject, publicKey, privateKey);

  const encoded = JSON.stringify(params.payload);
  let sentCount = 0;
  let failedCount = 0;
  const expiredEndpoints: { endpoint: string; error: string }[] = [];
  const errors: string[] = [];

  await Promise.all(
    params.subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          },
          encoded,
          { TTL: 60 * 60 }
        );
        sentCount += 1;
      } catch (err) {
        failedCount += 1;
        const anyErr = err as { statusCode?: number; message?: string };
        const msg = anyErr?.message || "Web push send failed";
        errors.push(msg);
        if (anyErr?.statusCode === 404 || anyErr?.statusCode === 410) {
          expiredEndpoints.push({ endpoint: sub.endpoint, error: msg });
        }
      }
    })
  );

  return {
    sentCount,
    failedCount,
    expiredEndpoints,
    errors,
  };
}
