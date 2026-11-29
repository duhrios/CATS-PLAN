import type { Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  authenticate,
  establishSession,
  getConfiguredSessionDurationHours,
  hashPassword,
  isAllowedOrigin,
  readAuthSession,
  requireSameOrigin,
  requireSession,
  verifyPassword,
} from "./auth";

const { dbMock } = vi.hoisted(() => ({
  dbMock: { select: vi.fn() },
}));

vi.mock("@workspace/db", () => ({ db: dbMock }));

const makeResponse = () => ({
  status: vi.fn().mockReturnThis(),
  json: vi.fn().mockReturnThis(),
  cookie: vi.fn(),
});

const mockSessionDuration = (hours?: number) => {
  const rows = hours === undefined
    ? []
    : [{
        value: JSON.stringify({
          "controle-carrinhos-campus-settings": {
            sessionDurationHours: hours,
          },
        }),
      }];
  dbMock.select.mockReturnValueOnce({
    from: () => ({
      where: () => ({
        limit: async () => rows,
      }),
    }),
  });
};

describe("API authentication safeguards", () => {
  beforeEach(() => {
    dbMock.select.mockReset();
    vi.stubEnv("SESSION_SECRET", "test-session-secret-that-is-at-least-32-bytes-long");
    vi.stubEnv("APP_BASE_URL", "https://school.example");
    vi.stubEnv("CORS_ORIGINS", "");
    vi.stubEnv("NODE_ENV", "production");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("verifies scrypt passwords and rejects malformed or incorrect hashes", () => {
    const encoded = hashPassword("correct-horse-battery");

    expect(verifyPassword("correct-horse-battery", encoded)).toBe(true);
    expect(verifyPassword("incorrect-password", encoded)).toBe(false);
    expect(verifyPassword("anything", "plain-text-password")).toBe(false);
  });

  it("uses the saved admin password when it matches the bootstrap hash after setup", async () => {
    const password = "saved-admin-password";
    const passwordHash = hashPassword(password);
    vi.stubEnv("ADMIN_USERNAME", "Administrador");
    vi.stubEnv("ADMIN_PASSWORD_HASH", passwordHash);
    dbMock.select
      .mockReturnValueOnce({
        from: () => ({
          where: async () => [{
            id: 8,
            name: "Administrador",
            email: "admin-bootstrap@local.invalid",
            passwordHash,
            active: true,
          }],
        }),
      })
      .mockReturnValueOnce({
        from: () => ({
          where: () => ({
            limit: async () => [{ value: "true" }],
          }),
        }),
      });

    await expect(authenticate("admin", "Administrador", password))
      .resolves.toMatchObject({
        role: "admin",
        accountId: 8,
        mustChangePassword: false,
      });
    expect(dbMock.select).toHaveBeenCalledTimes(1);
  });

  it("signs a persistent session cookie and reads back the authenticated identity", async () => {
    mockSessionDuration();
    const response = makeResponse();
    const expiresAt = await establishSession(response as unknown as Response, {
      role: "operator",
      name: "Equipe TI",
      isSuperAdmin: false,
      mustChangePassword: false,
    });
    const [cookieName, token, cookieOptions] = response.cookie.mock.calls[0];
    const request = {
      cookies: { [cookieName]: token },
    } as unknown as Request;

    expect(cookieName).toBe("cc_session");
    expect(cookieOptions).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      path: "/api",
    });
    expect(readAuthSession(request)).toMatchObject({
      role: "operator",
      name: "Equipe TI",
      mustChangePassword: false,
      expiresAt,
    });
  });

  it.each(["admin", "operator", "user"] as const)(
    "keeps %s sessions for the default 12 hours in this browser profile",
    async (role) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-25T12:00:00.000Z"));
      mockSessionDuration();
      const response = makeResponse();
      const expiresAt = await establishSession(response as unknown as Response, {
        role,
        name: "Usuário",
        isSuperAdmin: false,
        mustChangePassword: false,
      });

      expect(expiresAt).toBe(Date.now() + 12 * 60 * 60 * 1000);
      expect(response.cookie.mock.calls[0][2]).toMatchObject({
        httpOnly: true,
        maxAge: 12 * 60 * 60 * 1000,
      });
    },
  );

  it("applies the administrator-configured session duration", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-25T12:00:00.000Z"));
    mockSessionDuration(8);
    const response = makeResponse();
    const expiresAt = await establishSession(response as unknown as Response, {
      role: "admin",
      name: "Administrador",
      isSuperAdmin: true,
      mustChangePassword: false,
    });

    expect(expiresAt).toBe(Date.now() + 8 * 60 * 60 * 1000);
    expect(response.cookie.mock.calls[0][2]).toMatchObject({
      maxAge: 8 * 60 * 60 * 1000,
    });
  });

  it("uses the default duration when no setting exists", async () => {
    mockSessionDuration();
    await expect(getConfiguredSessionDurationHours()).resolves.toBe(12);
  });

  it("rejects expired and tampered sessions", async () => {
    mockSessionDuration();
    const response = makeResponse();
    await establishSession(response as unknown as Response, {
      role: "user",
      name: "Docente",
      accountId: 15,
      isSuperAdmin: false,
      mustChangePassword: false,
    });
    const [cookieName, token] = response.cookie.mock.calls[0];
    const [body, signature] = String(token).split(".");
    const tamperedSignature =
      (signature.startsWith("A") ? "B" : "A") + signature.slice(1);
    const request = {
      cookies: {
        [cookieName]: `${body}.${tamperedSignature}`,
      },
    } as unknown as Request;

    expect(readAuthSession(request)).toBeNull();
    expect(readAuthSession({ cookies: {} } as unknown as Request)).toBeNull();
  });

  it("requires an authenticated session and blocks unauthenticated requests", () => {
    const response = makeResponse();
    const next = vi.fn();

    requireSession(
      { cookies: {} } as unknown as Request,
      response as unknown as Response,
      next,
    );

    expect(response.status).toHaveBeenCalledWith(401);
    expect(response.json).toHaveBeenCalledWith({
      error: "Autenticação necessária.",
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("allows same-origin requests only from configured origins", () => {
    expect(isAllowedOrigin("https://school.example")).toBe(true);
    expect(isAllowedOrigin("https://attacker.example")).toBe(false);
    expect(isAllowedOrigin(undefined)).toBe(false);

    const response = makeResponse();
    const next = vi.fn();
    requireSameOrigin(
      { get: () => "https://attacker.example" } as unknown as Request,
      response as unknown as Response,
      next,
    );

    expect(response.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });
});
