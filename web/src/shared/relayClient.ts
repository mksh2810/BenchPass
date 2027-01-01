import { Place } from "@benchpass/shared";

export interface HandoffCreated {
  readonly id: string;
  readonly state: "PENDING";
  readonly expiresAt: number;
}

export interface HandoffRedeemed {
  readonly id: string;
  readonly place: Place;
}

export interface ReceiveCodeInfo {
  readonly code: string;
  readonly matchCode: string;
  readonly pcLabel: string;
  readonly expiresAt: number;
}

export interface DeviceInfo {
  readonly id: string;
  readonly label: string;
  readonly createdAt: number;
  readonly lastSeenAt: number;
  readonly activeNow: boolean;
}

export type WsEvent =
  | { readonly type: "handoff_ready"; readonly id: string; readonly expiresAt: number }
  | { readonly type: "handoff_ended"; readonly id: string; readonly state: string };

export async function getSessionUser(): Promise<string | null> {
  try {
    const res = await fetch("/api/me", { credentials: "same-origin" });
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as { userId?: unknown };
    return typeof data.userId === "string" ? data.userId : null;
  } catch {
    return null;
  }
}

export async function loginDemo(username: string): Promise<string> {
  const res = await fetch("/api/login", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username }),
  });
  if (!res.ok) {
    throw new Error("Sign-in failed. Use 2–32 letters, numbers, dots, underscores, or hyphens.");
  }
  const data = (await res.json()) as { userId: string };
  return data.userId;
}

export async function logoutDemo(): Promise<void> {
  await fetch("/api/logout", {
    method: "POST",
    credentials: "same-origin",
  });
}

export async function createHandoff(
  place: Place,
  targetDeviceId?: string,
): Promise<HandoffCreated> {
  const validated = Place.parse(place);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (targetDeviceId) {
    headers["X-Target-Device-Id"] = targetDeviceId;
  }
  const res = await fetch("/api/handoff", {
    method: "POST",
    credentials: "same-origin",
    headers,
    body: JSON.stringify(validated),
  });
  if (res.status === 401) {
    throw new Error("Sign in first so your laptop can receive this handoff.");
  }
  if (res.status === 429) {
    throw new Error("Too many requests. Wait a moment and try again.");
  }
  if (!res.ok) {
    throw new Error("Could not send handoff to relay.");
  }
  return (await res.json()) as HandoffCreated;
}

export async function cancelHandoff(id: string): Promise<void> {
  const res = await fetch(`/api/handoff/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (!res.ok && res.status !== 409 && res.status !== 410) {
    throw new Error("Could not cancel handoff.");
  }
}

export async function redeemHandoff(id: string, deviceId?: string): Promise<HandoffRedeemed> {
  const headers: Record<string, string> = {};
  if (deviceId) {
    headers["X-Device-Id"] = deviceId;
  }
  const res = await fetch(`/api/handoff/${encodeURIComponent(id)}/redeem`, {
    method: "POST",
    credentials: "same-origin",
    headers,
  });
  if (res.status === 401) {
    throw new Error("Sign in as the same user to continue.");
  }
  if (res.status === 403) {
    throw new Error("This handoff is assigned to a different laptop or user.");
  }
  if (res.status === 410) {
    throw new Error("This handoff has expired (5-minute limit).");
  }
  if (res.status === 409) {
    throw new Error("This handoff was already used or cancelled.");
  }
  if (!res.ok) {
    throw new Error("Could not redeem handoff.");
  }
  const raw = (await res.json()) as { id: string; place: unknown };
  return {
    id: raw.id,
    place: Place.parse(raw.place),
  };
}

export async function createReceiveCode(pcLabel?: string): Promise<ReceiveCodeInfo> {
  const res = await fetch("/api/receive", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(pcLabel ? { pcLabel } : {}),
  });
  if (res.status === 401) {
    throw new Error("Sign in on the shared PC first.");
  }
  if (!res.ok) {
    throw new Error("Could not create receive QR code.");
  }
  return (await res.json()) as ReceiveCodeInfo;
}

export async function previewReceiveCode(code: string): Promise<ReceiveCodeInfo> {
  const res = await fetch(`/api/receive/${encodeURIComponent(code)}/preview`, {
    credentials: "same-origin",
  });
  if (res.status === 401) {
    throw new Error("Sign in as the same user as the shared PC.");
  }
  if (res.status === 403) {
    throw new Error("This QR code belongs to a different user.");
  }
  if (res.status === 410) {
    throw new Error("This QR code has expired (2-minute limit).");
  }
  if (res.status === 409) {
    throw new Error("This QR code was already used.");
  }
  if (res.status === 404) {
    throw new Error("QR code not found.");
  }
  if (!res.ok) {
    throw new Error("Could not verify QR code.");
  }
  return (await res.json()) as ReceiveCodeInfo;
}

export async function sendToReceiveCode(code: string, place: Place): Promise<HandoffCreated> {
  const validated = Place.parse(place);
  const res = await fetch(`/api/receive/${encodeURIComponent(code)}/send`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(validated),
  });
  if (res.status === 401) {
    throw new Error("Sign in first.");
  }
  if (res.status === 403) {
    throw new Error("This QR code belongs to a different user.");
  }
  if (res.status === 410) {
    throw new Error("This QR code has expired.");
  }
  if (res.status === 409) {
    throw new Error("This QR code was already used.");
  }
  if (!res.ok) {
    throw new Error("Could not send to shared PC.");
  }
  return (await res.json()) as HandoffCreated;
}

export async function registerLaptopPresence(id: string, label: string): Promise<DeviceInfo> {
  const res = await fetch("/api/devices/register", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, label }),
  });
  if (!res.ok) {
    throw new Error("Could not register laptop presence.");
  }
  const data = (await res.json()) as { device: DeviceInfo };
  return data.device;
}

export async function getVapidPublicKey(): Promise<string> {
  const res = await fetch("/api/push/vapid-public-key", { credentials: "same-origin" });
  if (!res.ok) {
    throw new Error("Push notifications are not configured on the relay.");
  }
  const data = (await res.json()) as { publicKey: string };
  return data.publicKey;
}

export async function subscribeDevice(
  label: string,
  subscription: PushSubscriptionJSON,
): Promise<DeviceInfo> {
  const res = await fetch("/api/push/subscribe", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label, subscription }),
  });
  if (!res.ok) {
    throw new Error("Could not register this laptop for notifications.");
  }
  const data = (await res.json()) as { device: DeviceInfo };
  return data.device;
}

export async function listDevices(): Promise<readonly DeviceInfo[]> {
  const res = await fetch("/api/devices", { credentials: "same-origin" });
  if (!res.ok) {
    return [];
  }
  const data = (await res.json()) as { devices: DeviceInfo[] };
  return data.devices;
}

export async function deleteDevice(id: string): Promise<void> {
  const res = await fetch(`/api/devices/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (!res.ok) {
    throw new Error("Could not remove device.");
  }
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function connectRelayWs(
  onEvent: (event: WsEvent) => void,
  onStatusChange?: (connected: boolean) => void,
  deviceId?: string,
): () => void {
  if (typeof window === "undefined" || typeof WebSocket === "undefined") {
    return () => undefined;
  }

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const query = deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : "";
  const wsUrl = `${protocol}//${window.location.host}/ws${query}`;
  const ws = new WebSocket(wsUrl);

  ws.addEventListener("open", () => {
    onStatusChange?.(true);
  });

  ws.addEventListener("close", () => {
    onStatusChange?.(false);
  });

  ws.addEventListener("message", (msg) => {
    try {
      const data = JSON.parse(String(msg.data)) as { type?: unknown };
      if (data.type === "handoff_ready" || data.type === "handoff_ended") {
        onEvent(data as WsEvent);
      }
    } catch {
      // Ignore malformed messages
    }
  });

  return () => {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close();
    }
  };
}
