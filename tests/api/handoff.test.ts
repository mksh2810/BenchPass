import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { DEMO_PLACE, HANDOFF_MAX_BYTES, HANDOFF_TTL_MS } from "@benchpass/shared";
import { createRelayApp, createRelayDb, type RelayDb } from "../../relay/src/index.js";

interface TestContext {
  db: RelayDb;
  advanceTime: (ms: number) => void;
  app: ReturnType<typeof createRelayApp>;
}

const openDbs: RelayDb[] = [];

function setupRelay(rateLimit?: { windowMs: number; max: number }): TestContext {
  let currentTime = 1_700_000_000_000;
  const db = createRelayDb(":memory:");
  openDbs.push(db);

  const app = createRelayApp({
    db,
    allowedOrigins: ["http://localhost:3000"],
    sessionSecret: "test-session-secret-not-for-prod",
    now: () => currentTime,
    ...(rateLimit !== undefined ? { rateLimit } : {}),
  });

  return {
    db,
    advanceTime: (ms: number) => {
      currentTime += ms;
    },
    app,
  };
}

afterEach(() => {
  while (openDbs.length > 0) {
    const db = openDbs.pop();
    db?.close();
  }
});

describe("Relay handoff API", () => {
  it("requires authentication and supports login/logout session cookies", async () => {
    const { app } = setupRelay();

    const unauthCreate = await request(app).post("/api/handoff").send(DEMO_PLACE);
    expect(unauthCreate.status).toBe(401);

    const agent = request.agent(app);
    const loginRes = await agent.post("/api/login").send({ username: "alex" });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body).toEqual({ userId: "alex" });

    const setCookieHeader = loginRes.headers["set-cookie"];
    expect(Array.isArray(setCookieHeader)).toBe(true);
    expect(String(setCookieHeader)).toContain("HttpOnly");

    const logoutRes = await agent.post("/api/logout");
    expect(logoutRes.status).toBe(200);

    const afterLogout = await agent.post("/api/handoff").send(DEMO_PLACE);
    expect(afterLogout.status).toBe(401);
  });

  it("rejects extra, missing, and oversized (> 1 KB) handoff payloads", async () => {
    const { app } = setupRelay();
    const agent = request.agent(app);
    await agent.post("/api/login").send({ username: "alex" });

    const extraRes = await agent
      .post("/api/handoff")
      .send({ ...DEMO_PLACE, patientName: "Nope" });
    expect(extraRes.status).toBe(400);

    const missingRes = await agent
      .post("/api/handoff")
      .send({ v: 1, runId: "R-0427" });
    expect(missingRes.status).toBe(400);

    const oversizedBody = JSON.stringify({
      v: 1,
      runId: "R-0427",
      view: "summary",
      pad: "x".repeat(HANDOFF_MAX_BYTES),
    });
    const oversizedRes = await agent
      .post("/api/handoff")
      .set("Content-Type", "application/json")
      .send(oversizedBody);
    expect(oversizedRes.status).toBe(413);
  });

  it("redeems a handoff once and rejects replay", async () => {
    const { app } = setupRelay();
    const agent = request.agent(app);
    await agent.post("/api/login").send({ username: "alex" });

    const createRes = await agent.post("/api/handoff").send(DEMO_PLACE);
    expect(createRes.status).toBe(201);
    const created = createRes.body as { id: string; state: string; expiresAt: number };
    expect(typeof created.id).toBe("string");
    expect(created.state).toBe("PENDING");

    const firstRedeem = await agent.post(`/api/handoff/${created.id}/redeem`);
    expect(firstRedeem.status).toBe(200);
    expect(firstRedeem.body).toEqual({ id: created.id, place: DEMO_PLACE });

    const replayRedeem = await agent.post(`/api/handoff/${created.id}/redeem`);
    expect(replayRedeem.status).toBe(409);
  });

  it("allows only one winner when two redeem requests arrive concurrently", async () => {
    const { app } = setupRelay();
    const agent = request.agent(app);
    await agent.post("/api/login").send({ username: "alex" });

    const createRes = await agent.post("/api/handoff").send(DEMO_PLACE);
    const { id } = createRes.body as { id: string };

    const [r1, r2] = await Promise.all([
      agent.post(`/api/handoff/${id}/redeem`),
      agent.post(`/api/handoff/${id}/redeem`),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
  });

  it("blocks another user from redeeming or cancelling a handoff", async () => {
    const { app } = setupRelay();
    const userA = request.agent(app);
    const userB = request.agent(app);

    await userA.post("/api/login").send({ username: "alex" });
    await userB.post("/api/login").send({ username: "sam" });

    const createRes = await userA.post("/api/handoff").send(DEMO_PLACE);
    const { id } = createRes.body as { id: string };

    const wrongRedeem = await userB.post(`/api/handoff/${id}/redeem`);
    expect(wrongRedeem.status).toBe(403);

    const wrongCancel = await userB.delete(`/api/handoff/${id}`);
    expect(wrongCancel.status).toBe(403);

    // Owner can still redeem after failed attempts by another user
    const ownerRedeem = await userA.post(`/api/handoff/${id}/redeem`);
    expect(ownerRedeem.status).toBe(200);
    expect(ownerRedeem.body).toEqual({ id, place: DEMO_PLACE });
  });

  it("cancels a pending handoff and prevents subsequent redeem", async () => {
    const { app } = setupRelay();
    const agent = request.agent(app);
    await agent.post("/api/login").send({ username: "alex" });

    const createRes = await agent.post("/api/handoff").send(DEMO_PLACE);
    const { id } = createRes.body as { id: string };

    const cancelRes = await agent.delete(`/api/handoff/${id}`);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body).toEqual({ id, state: "CANCELLED" });

    const redeemAfterCancel = await agent.post(`/api/handoff/${id}/redeem`);
    expect(redeemAfterCancel.status).toBe(409);
  });

  it("expires handoffs after 5 minutes using the injected clock", async () => {
    const { app, advanceTime } = setupRelay();
    const agent = request.agent(app);
    await agent.post("/api/login").send({ username: "alex" });

    const createRes = await agent.post("/api/handoff").send(DEMO_PLACE);
    const { id } = createRes.body as { id: string };

    advanceTime(HANDOFF_TTL_MS + 1);

    const expiredRedeem = await agent.post(`/api/handoff/${id}/redeem`);
    expect(expiredRedeem.status).toBe(410);
  });

  it("enforces allowed Origin checks on state-changing requests", async () => {
    const { app } = setupRelay();
    const agent = request.agent(app);
    await agent.post("/api/login").send({ username: "alex" });

    const badOriginRes = await agent
      .post("/api/handoff")
      .set("Origin", "https://evil.example")
      .send(DEMO_PLACE);
    expect(badOriginRes.status).toBe(403);

    const goodOriginRes = await agent
      .post("/api/handoff")
      .set("Origin", "http://localhost:3000")
      .send(DEMO_PLACE);
    expect(goodOriginRes.status).toBe(201);
  });

  it("enforces rate limits with 429 when exceeded", async () => {
    const { app, advanceTime } = setupRelay({ windowMs: 60_000, max: 3 });
    const agent = request.agent(app);
    await agent.post("/api/login").send({ username: "alex" });

    const r1 = await agent.post("/api/handoff").send(DEMO_PLACE);
    const r2 = await agent.post("/api/handoff").send(DEMO_PLACE);
    const r3 = await agent.post("/api/handoff").send(DEMO_PLACE);
    expect([r1.status, r2.status, r3.status]).toEqual([201, 201, 201]);

    const limited = await agent.post("/api/handoff").send(DEMO_PLACE);
    expect(limited.status).toBe(429);

    advanceTime(60_001);
    const afterWindow = await agent.post("/api/handoff").send(DEMO_PLACE);
    expect(afterWindow.status).toBe(201);
  });
});
