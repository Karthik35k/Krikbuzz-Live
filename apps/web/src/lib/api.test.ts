import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";

describe("Frontend API client auth handling", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("posts signup payload and parses token + user response", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          token: "jwt-token-123",
          user: { id: "u1", email: "fan@example.com", name: "Fan", role: "FAN" },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      )
    );

    const result = await api.signup({
      email: "fan@example.com",
      password: "Password123!",
      name: "Fan",
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/signup",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          email: "fan@example.com",
          password: "Password123!",
          name: "Fan",
        }),
      })
    );
    expect(result.token).toBe("jwt-token-123");
    expect(result.user.email).toBe("fan@example.com");
  });

  it("posts login payload and surfaces clear NETWORK_ERROR on CORS/fetch failure", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(
      api.login({ email: "fan@example.com", password: "Password123!" })
    ).rejects.toMatchObject({
      name: "ApiError",
      status: 0,
      code: "NETWORK_ERROR",
    });
  });

  it("rejects incomplete auth payloads without returning invalid tokens", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    await expect(
      api.login({ email: "fan@example.com", password: "Password123!" })
    ).rejects.toBeInstanceOf(ApiError);
  });

  it("surfaces backend error message on 401 login failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Invalid email or password", code: "INVALID_CREDENTIALS" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })
    );

    await expect(
      api.login({ email: "fan@example.com", password: "wrong" })
    ).rejects.toMatchObject({
      status: 401,
      message: "Invalid email or password",
      code: "INVALID_CREDENTIALS",
    });
  });
});
