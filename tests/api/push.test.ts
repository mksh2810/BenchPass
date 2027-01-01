import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { DEMO_PLACE } from "@benchpass/shared";
import {
  createPushSender,
  createRelayApp,
  createRelayDb,
  type RelayDb,
} from "../../relay/src/index.js";

const openDbs: RelayDb[] = [];

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
});

describe("Web Push & devices API", () => {
  it("subscribes, lists without leaking keys, deletes, and sends only opaque handoff ID", async () => {
    const db = createRelayDb(":memory:");
    openDbs.push(db);

    const sentPayloads: string[] = [];
    const pushSender = createPushSender({
      vapidPublicKey: "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8",
      vapidPrivateKey: "UUxI4O8-FbRouADVXc-hK2D9R24974q7N5K9H2fN6lM",
      sendNotification: (_sub, payload) => {
        sentPayloads.push(payload);
        return Promise.resolve();
      },
    });

    const app = createRelayApp({
      db,
      allowedOrigins: ["http://localhost:3000"],
      sessionSecret: "test-push-secret-not-for-prod",
      pushSender,
    });

    const userA = request.agent(app);
    const userB = request.agent(app);
    await userA.post("/api/login").send({ username: "alex" });
    await userB.post("/api/login").send({ username: "sam" });

    const keyRes = await userA.get("/api/push/vapid-public-key");
    expect(keyRes.status).toBe(200);
    expect(typeof (keyRes.body as { publicKey: string }).publicKey).toBe("string");

    const subRes = await userA.post("/api/push/subscribe").send({
      label: "Lab Laptop",
      subscription: {
        endpoint: "https://push.example.test/sub/123",
        keys: { p256dh: "p256dh-secret-key", auth: "auth-secret-key" },
      },
    });
    expect(subRes.status).toBe(201);
    const deviceId = (subRes.body as { device: { id: string } }).device.id;

    const listRes = await userA.get("/api/devices");
    expect(listRes.status).toBe(200);
    const serializedDevices = JSON.stringify(listRes.body);
    expect(serializedDevices).toContain("Lab Laptop");
    expect(serializedDevices).not.toContain("p256dh-secret-key");
    expect(serializedDevices).not.toContain("auth-secret-key");
    expect(serializedDevices).not.toContain("https://push.example.test");

    // Handoff triggers push containing ONLY { id }
    const handoffRes = await userA.post("/api/handoff").send(DEMO_PLACE);
    expect(handoffRes.status).toBe(201);
    const handoffId = (handoffRes.body as { id: string }).id;

    await Promise.resolve();
    expect(sentPayloads).toEqual([JSON.stringify({ id: handoffId })]);
    expect(sentPayloads[0]).not.toContain("R-0427");
    expect(sentPayloads[0]).not.toContain("s07");

    // Other user cannot delete userA's device
    const wrongDelete = await userB.delete(`/api/devices/${deviceId}`);
    expect(wrongDelete.status).toBe(403);

    const ownerDelete = await userA.delete(`/api/devices/${deviceId}`);
    expect(ownerDelete.status).toBe(200);
  });
});
