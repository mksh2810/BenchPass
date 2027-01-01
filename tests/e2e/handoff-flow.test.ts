import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { DEMO_PLACE } from "@benchpass/shared";
import {
  createRelayDb,
  createRelayServer,
  type RelayDb,
  type RelayServerBundle,
} from "../../relay/src/index.js";

const openServers: RelayServerBundle[] = [];
const openDbs: RelayDb[] = [];
const openSockets: WebSocket[] = [];

async function startServer() {
  const db = createRelayDb(":memory:");
  openDbs.push(db);
  const bundle = createRelayServer({
    db,
    allowedOrigins: ["http://localhost:3000"],
    sessionSecret: "e2e-test-secret",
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
  };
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

describe("End-to-end BenchPass flows", () => {
  it("completes Send-to-laptop and Scan-to-receive flows restoring R-0427 Sample 07 step 3", async () => {
    const { baseUrl, wsUrl } = await startServer();

    const phoneLogin = await request(baseUrl).post("/api/login").send({ username: "alex" });
    const phoneCookie = (phoneLogin.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";

    const laptopLogin = await request(baseUrl).post("/api/login").send({ username: "alex" });
    const laptopCookie = (laptopLogin.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";

    const ws = new WebSocket(`${wsUrl}?deviceId=bench-laptop-1`, {
      headers: { Cookie: laptopCookie, Origin: "http://localhost:3000" },
    });
    const otherLaptopWs = new WebSocket(`${wsUrl}?deviceId=other-laptop-2`, {
      headers: { Cookie: laptopCookie, Origin: "http://localhost:3000" },
    });
    openSockets.push(ws, otherLaptopWs);
    await Promise.all([
      new Promise<void>((resolve) => {
        ws.once("open", () => {
          resolve();
        });
      }),
      new Promise<void>((resolve) => {
        otherLaptopWs.once("open", () => {
          resolve();
        });
      }),
    ]);

    let otherLaptopNotified = false;
    otherLaptopWs.on("message", () => {
      otherLaptopNotified = true;
    });

    const messageQueue: { type: string; id: string }[] = [];
    const waiters: ((msg: { type: string; id: string }) => void)[] = [];
    ws.on("message", (data) => {
      const parsed = JSON.parse(Buffer.isBuffer(data) ? data.toString("utf8") : "") as {
        type: string;
        id: string;
      };
      const waiter = waiters.shift();
      if (waiter) {
        waiter(parsed);
      } else {
        messageQueue.push(parsed);
      }
    });

    const nextMessage = (): Promise<{ type: string; id: string }> => {
      const queued = messageQueue.shift();
      if (queued) {
        return Promise.resolve(queued);
      }
      return new Promise((resolve) => {
        waiters.push(resolve);
      });
    };

    // Flow 1: Send Sample 07 to chosen laptop only (bench-laptop-1)
    const sendRes = await request(baseUrl)
      .post("/api/handoff")
      .set("Cookie", phoneCookie)
      .set("X-Target-Device-Id", "bench-laptop-1")
      .send(DEMO_PLACE);
    expect(sendRes.status).toBe(201);

    const ready1 = await nextMessage();
    expect(ready1.type).toBe("handoff_ready");
    expect(otherLaptopNotified).toBe(false);

    // Wrong laptop cannot redeem a targeted handoff
    const wrongRedeem = await request(baseUrl)
      .post(`/api/handoff/${ready1.id}/redeem`)
      .set("Cookie", laptopCookie)
      .set("X-Device-Id", "other-laptop-2");
    expect(wrongRedeem.status).toBe(403);

    const redeem1 = await request(baseUrl)
      .post(`/api/handoff/${ready1.id}/redeem`)
      .set("Cookie", laptopCookie)
      .set("X-Device-Id", "bench-laptop-1");
    expect(redeem1.status).toBe(200);
    expect(redeem1.body).toEqual({
      id: ready1.id,
      place: { v: 1, runId: "R-0427", view: "step", sampleRef: "s07", step: 3 },
    });

    const ended1 = await nextMessage();
    expect(ended1.type).toBe("handoff_ended");

    // Flow 2: Scan to receive on shared PC
    const receiveRes = await request(baseUrl)
      .post("/api/receive")
      .set("Cookie", laptopCookie)
      .send({ pcLabel: "Shared Bench PC" });
    expect(receiveRes.status).toBe(201);
    const { code, matchCode } = receiveRes.body as { code: string; matchCode: string };

    const previewRes = await request(baseUrl)
      .get(`/api/receive/${code}/preview`)
      .set("Cookie", phoneCookie);
    expect(previewRes.status).toBe(200);
    expect((previewRes.body as { matchCode: string }).matchCode).toBe(matchCode);

    const sendPcRes = await request(baseUrl)
      .post(`/api/receive/${code}/send`)
      .set("Cookie", phoneCookie)
      .send(DEMO_PLACE);
    expect(sendPcRes.status).toBe(201);

    const ready2 = await nextMessage();
    expect(ready2.type).toBe("handoff_ready");
    const redeem2 = await request(baseUrl)
      .post(`/api/handoff/${ready2.id}/redeem`)
      .set("Cookie", laptopCookie);
    expect(redeem2.status).toBe(200);
    expect(redeem2.body).toEqual({
      id: ready2.id,
      place: { v: 1, runId: "R-0427", view: "step", sampleRef: "s07", step: 3 },
    });
  });
});
