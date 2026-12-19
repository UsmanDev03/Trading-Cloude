import type { AlertSignal } from "./types";
import { batchSummary } from "./format";

export type NotifyPermission = "unsupported" | "default" | "granted" | "denied";

interface NotifyApi {
  permission: NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
  new (title: string, opts?: NotificationOptions): { onclick: ((this: unknown) => void) | null; close(): void };
}
const api = (): NotifyApi | null => {
  const N = (globalThis as unknown as { Notification?: NotifyApi }).Notification;
  return N ?? null;
};

export function notificationPermission(): NotifyPermission {
  const N = api();
  return N ? (N.permission as NotifyPermission) : "unsupported";
}

/** Call from a click handler (browsers require a user gesture). */
export async function requestNotificationPermission(): Promise<NotifyPermission> {
  const N = api();
  if (!N) return "unsupported";
  try {
    return (await N.requestPermission()) as NotifyPermission;
  } catch {
    return notificationPermission();
  }
}

export function showAlertNotification(items: AlertSignal[], onClick?: () => void): boolean {
  const N = api();
  if (!N || N.permission !== "granted" || !items.length) return false;
  const { title, body } = batchSummary(items);
  try {
    const n = new N(title, { body, tag: "smc-signal" });
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        /* ignore */
      }
      onClick?.();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}
