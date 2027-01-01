import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { DEMO_PLACE, RECEIVE_QR_TTL_MS } from "@benchpass/shared";
import { createRelayApp, createRelayDb, type RelayDb } from "../../relay/src/index.js";

const openDbs: RelayDb[] = [];

function setupRelay() {
  let currentTime = 1_700_000_000_000;
  const db = createRelayDb(":memory:");
  openDbs.push(db);

  const app = createRelayApp({
    db,
    allowedOrigins: ["http://localhost:3000"],
    sessionSecret: "test-receive-secret-not-for-prod",
    now: () => currentTime,
  });

  return {
    app,
    advanceTime: (ms: number) => {
      currentTime += ms;
    },
  };
}

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close();
  }
});

describe("Shared PC receive QR API", () => {
  it("creates a 4-digit match code, previews, sends once, and redeems", async () => {
    const { app } = setupRelay();
    const pc = request.agent(app);
    const phone = request.agent(app);

    await pc.post("/api/login").send({ username: "alex" });
    await phone.post("/api/login").send({ username: "alex" });

    const receiveRes = await pc.post("/api/receive").send({ pcLabel: "Bench PC 2" });
    expect(receiveRes.status).toBe(201);
    const { code, matchCode } = receiveRes.body as { code: string; matchCode: string };
    expect(matchCode).toMatch(/^\d{4}$/);

    const previewRes = await phone.get(`/api/receive/${code}/preview`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.body).toMatchObject({ code, matchCode, pcLabel: "Bench PC 2" });

    const sendRes = await phone.post(`/api/receive/${code}/send`).send(DEMO_PLACE);
    expect(sendRes.status).toBe(201);
    const { id } = sendRes.body as { id: string; matchCode: string };

    const redeemRes = await pc.post(`/api/handoff/${id}/redeem`);
    expect(redeemRes.status).toBe(200);
    expect(redeemRes.body).toEqual({ id, place: DEMO_PLACE });

    // Reused receive code fails with 409
    const reuseRes = await phone.post(`/api/receive/${code}/send`).send(DEMO_PLACE);
    expect(reuseRes.status).toBe(409);
  });

  it("rejects expired receive codes after 2 minutes", async () => {
    const { app, advanceTime } = setupRelay();
    const agent = request.agent(app);
    await agent.post("/api/login").send({ username: "alex" });

    const receiveRes = await agent.post("/api/receive").send({});
    const { code } = receiveRes.body as { code: string };

    advanceTime(RECEIVE_QR_TTL_MS + 1);

    const previewExpired = await agent.get(`/api/receive/${code}/preview`);
    expect(previewExpired.status).toBe(410);

    const sendExpired = await agent.post(`/api/receive/${code}/send`).send(DEMO_PLACE);
    expect(sendExpired.status).toBe(410);
  });

  it("blocks another user from previewing or sending to a receive code", async () => {
    const { app } = setupRelay();
    const userA = request.agent(app);
    const userB = request.agent(app);

    await userA.post("/api/login").send({ username: "alex" });
    await userB.post("/api/login").send({ username: "sam" });

    const receiveRes = await userA.post("/api/receive").send({});
    const { code } = receiveRes.body as { code: string };

    const previewWrong = await userB.get(`/api/receive/${code}/preview`);
    expect(previewWrong.status).toBe(403);

    const sendWrong = await userB.post(`/api/receive/${code}/send`).send(DEMO_PLACE);
    expect(sendWrong.status).toBe(403);
  });
});
