// Service worker for BenchPass Web Push notifications.
// Privacy rule: fixed notification text and only the opaque handoff ID.

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let handoffId = "";
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed.id === "string") {
        handoffId = parsed.id;
      }
    } catch {
      handoffId = "";
    }
  }

  event.waitUntil(
    self.registration.showNotification("BioLab: a run is ready to continue", {
      body: "Open BenchPass to continue.",
      tag: "benchpass-handoff",
      data: { handoffId },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const handoffId =
    event.notification.data && typeof event.notification.data.handoffId === "string"
      ? event.notification.data.handoffId
      : "";
  const targetUrl = handoffId
    ? `/laptop?handoffId=${encodeURIComponent(handoffId)}`
    : "/laptop";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client && client.url.includes("/laptop")) {
          if ("navigate" in client && handoffId) {
            return client.navigate(targetUrl).then((navigated) => navigated?.focus());
          }
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
