import {
  generateVAPIDKeys,
  sendNotification,
  setVapidDetails,
  type PushSubscription,
} from "web-push";
import type { StoredPushSubscription } from "./db.js";

export interface PushSenderOptions {
  readonly vapidPublicKey?: string;
  readonly vapidPrivateKey?: string;
  readonly vapidSubject?: string;
  readonly sendNotification?: (subscription: PushSubscription, payload: string) => Promise<void>;
}

export interface PushSender {
  readonly publicKey: string;
  sendHandoffPush: (
    subscriptions: readonly StoredPushSubscription[],
    handoffId: string,
  ) => Promise<void>;
}

/**
 * Configures VAPID Web Push and sends minimal opaque handoff notifications ({ id } only).
 */
export function createPushSender(options: PushSenderOptions = {}): PushSender {
  const hasExplicitKeys =
    typeof options.vapidPublicKey === "string" &&
    options.vapidPublicKey.length > 0 &&
    typeof options.vapidPrivateKey === "string" &&
    options.vapidPrivateKey.length > 0;

  const keys = hasExplicitKeys
    ? {
        publicKey: options.vapidPublicKey ?? "",
        privateKey: options.vapidPrivateKey ?? "",
      }
    : generateVAPIDKeys();

  const subject = options.vapidSubject ?? "mailto:demo@example.com";

  if (!options.sendNotification) {
    setVapidDetails(subject, keys.publicKey, keys.privateKey);
  }

  const sendFn =
    options.sendNotification ??
    (async (sub: PushSubscription, payload: string) => {
      await sendNotification(sub, payload);
    });

  return {
    publicKey: keys.publicKey,

    async sendHandoffPush(subscriptions, handoffId) {
      if (subscriptions.length === 0) {
        return;
      }
      // Privacy rule: push payload carries ONLY the opaque handoff ID.
      const payload = JSON.stringify({ id: handoffId });
      await Promise.allSettled(
        subscriptions.map((sub) =>
          sendFn(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth,
              },
            },
            payload,
          ),
        ),
      );
    },
  };
}
