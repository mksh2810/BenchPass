import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

export const SESSION_COOKIE_NAME = "bp_session";
const USERNAME_PATTERN = /^[a-z0-9._-]{2,32}$/i;

export function isValidDemoUsername(value: unknown): value is string {
  return typeof value === "string" && USERNAME_PATTERN.test(value);
}

function signValue(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

export function createSessionToken(userId: string, secret: string): string {
  const encodedUser = Buffer.from(userId, "utf8").toString("base64url");
  const sig = signValue(encodedUser, secret);
  return `${encodedUser}.${sig}`;
}

export function verifySessionToken(token: string, secret: string): string | null {
  const dotIndex = token.indexOf(".");
  if (dotIndex <= 0) {
    return null;
  }

  const encodedUser = token.slice(0, dotIndex);
  const providedSig = token.slice(dotIndex + 1);
  if (encodedUser.length === 0 || providedSig.length === 0) {
    return null;
  }

  const expectedSig = signValue(encodedUser, secret);
  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");

  if (providedBuf.length !== expectedBuf.length) {
    return null;
  }
  if (!timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }

  const userId = Buffer.from(encodedUser, "base64url").toString("utf8");
  return isValidDemoUsername(userId) ? userId : null;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) {
    return result;
  }

  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) {
      continue;
    }
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key.length > 0) {
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

const authenticatedUsers = new WeakMap<Request, string>();

export function getAuthenticatedUserId(req: Request): string {
  const userId = authenticatedUsers.get(req);
  if (!userId) {
    throw new Error("Missing authenticated userId on request");
  }
  return userId;
}

export function createRequireAuth(
  secret: string,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }

    const userId = verifySessionToken(token, secret);
    if (!userId) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }

    authenticatedUsers.set(req, userId);
    next();
  };
}
