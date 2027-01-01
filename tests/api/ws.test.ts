import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { DEMO_PLACE } from "@benchpass/shared";
import { createRelayDb, createRelayServer, type RelayDb, type RelayServerBundle } from "../../relay/src/index.js";

const openServers: RelayServerBundle[] = [];
const openDbs: RelayDb[] = [];
const openSockets: WebSocket[] = [];

async function startTestServer(): Promise<{
  baseUrl: string;
  wsUrl: string;
  bundle: RelayServerBundle;
}> {
  const db = createRelayDb(":memory:");
  openDbs.push(db);

  const bundle = createRelayServer({
    db,
    allowedOrigins: ["http://localhost:3000"],
    sessionSecret: "test-ws-secret-not-for-prod",
  });
  openServers.push(bundle);

  await new Promise<void>((resolve) => {
    bundle.server.listen(0, "127.0.0.1", () => {
      resolve();
    });
  });

  const addr = bundle.server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${String(addr.port)}`,
    wsUrl: `ws://127.0.0.1:${String(addr.port)}/ws`,
    bundle,
  };
}

function connectWs(wsUrl: string, headers: Record<string, string>): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { headers });
    openSockets.push(ws);
    ws.once("open", () => {
      resolve(ws);
    });
    ws.once("error", (err) => {
      reject(err);
    });
  });
}

function nextWsMessage(ws: WebSocket): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    ws.once("message", (data) => {
      const text = Buffer.isBuffer(data) ? data.toString("utf8") : "";
      resolve(JSON.parse(text) as Record<string, unknown>);
    });
  });
}

afterEach(() => {
  while (openSockets.length > 0) {
    openSockets.pop()?.close();
  }
  while (openServers.length > 0) {
    openServers.pop()?.close();
  }
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
});

describe("Relay WS /ws hub", () => {
  it("rejects unauthenticated and disallowed-origin WebSocket upgrades", async () => {
    const { wsUrl } = await startTestServer();

    await expect(connectWs(wsUrl, { Origin: "http://localhost:3000" })).rejects.toThrow();
    await expect(connectWs(wsUrl, { Origin: "https://evil.example" })).rejects.toThrow();
  });

  it("delivers opaque handoff_ready and handoff_ended events only to the same user", async () => {
    const { baseUrl, wsUrl } = await startTestServer();

    const loginA = await request(baseUrl).post("/api/login").send({ username: "alex" });
    const cookieA = (loginA.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";

    const loginB = await request(baseUrl).post("/api/login").send({ username: "sam" });
    const cookieB = (loginB.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";

    const wsA = await connectWs(wsUrl, { Cookie: cookieA, Origin: "http://localhost:3000" });
    const wsB = await connectWs(wsUrl, { Cookie: cookieB, Origin: "http://localhost:3000" });

    let userBReceived = false;
    wsB.on("message", () => {
      userBReceived = true;
    });

    const readyPromise = nextWsMessage(wsA);
    const createRes = await request(baseUrl)
      .post("/api/handoff")
      .set("Cookie", cookieA)
      .send(DEMO_PLACE);
    expect(createRes.status).toBe(201);
    const created = createRes.body as { id: string; expiresAt: number };

    const readyEvent = await readyPromise;
    expect(readyEvent).toEqual({
      type: "handoff_ready",
      id: created.id,
      expiresAt: created.expiresAt,
    });
    expect(JSON.stringify(readyEvent)).not.toContain("R-0427");
    expect(JSON.stringify(readyEvent)).not.toContain("s07");
    expect(userBReceived).toBe(false);

    const endedPromise = nextWsMessage(wsA);
    const redeemRes = await request(baseUrl)
      .post(`/api/handoff/${created.id}/redeem`)
      .set("Cookie", cookieA);
    expect(redeemRes.status).toBe(200);
    expect(redeemRes.body).toEqual({ id: created.id, place: DEMO_PLACE });

    const endedEvent = await endedPromise;
    expect(endedEvent).toEqual({
      type: "handoff_ended",
      id: created.id,
      state: "CLAIMED",
    });
  });

  it("registers laptop presence and reports activeNow when WebSocket is connected", async () => {
    const { baseUrl, wsUrl } = await startTestServer();
    const login = await request(baseUrl).post("/api/login").send({ username: "alex" });
    const cookie = (login.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";

    const regRes = await request(baseUrl)
      .post("/api/devices/register")
      .set("Cookie", cookie)
      .send({ id: "lap-bench-1", label: "Bench laptop" });
    expect(regRes.status).toBe(200);
    expect((regRes.body as { device: { activeNow: boolean } }).device.activeNow).toBe(false);

    const ws = new WebSocket(`${wsUrl}?deviceId=lap-bench-1`, {
      headers: { Cookie: cookie, Origin: "http://localhost:3000" },
    });
    openSockets.push(ws);
    await new Promise<void>((resolve) => {
      ws.once("open", () => {
        resolve();
      });
    });

    const listRes = await request(baseUrl).get("/api/devices").set("Cookie", cookie);
    expect(listRes.status).toBe(200);
    expect(listRes.body).toMatchObject({
      devices: [{ id: "lap-bench-1", label: "Bench laptop", activeNow: true }],
    });

    // Re-registering with a new browser ID but same label prunes the old non-push duplicate
    const reRegRes = await request(baseUrl)
      .post("/api/devices/register")
      .set("Cookie", cookie)
      .send({ id: "lap-bench-2", label: "Bench laptop" });
    expect(reRegRes.status).toBe(200);

    const listAfterRes = await request(baseUrl).get("/api/devices").set("Cookie", cookie);
    expect(listAfterRes.status).toBe(200);
    expect((listAfterRes.body as { devices: unknown[] }).devices).toHaveLength(1);
  });
});
