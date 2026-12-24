import { describe, expect, it } from "vitest";
import request from "supertest";
import { getAllowedOrigins } from "../src/config/env.js";
import { createApp } from "../src/app.js";

describe("CORS configuration and preflight", () => {
  it("normalizes CORS_ORIGIN entries with quotes, trailing slashes, paths, and casing", () => {
    expect(
      getAllowedOrigins(
        ' "https://Krikbuzz-Live-Iota-Ten.vercel.app/" , \'https://example.com/app\' , * '
      )
    ).toEqual([
      "https://krikbuzz-live-iota-ten.vercel.app",
      "https://example.com",
      "*",
    ]);
  });

  it("returns CORS preflight headers for allowed origins on auth endpoints", async () => {
    const prevCors = process.env.CORS_ORIGIN;
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.CORS_ORIGIN = "https://krikbuzz-live-iota-ten.vercel.app";
    process.env.NODE_ENV = "production";

    try {
      const { env } = await import("../src/config/env.js");
      const orig = env.CORS_ORIGIN;
      env.CORS_ORIGIN = "https://krikbuzz-live-iota-ten.vercel.app";
      try {
        const app = createApp();
        const res = await request(app)
          .options("/api/auth/login")
          .set("Origin", "https://krikbuzz-live-iota-ten.vercel.app")
          .set("Access-Control-Request-Method", "POST")
          .set("Access-Control-Request-Headers", "content-type");

        expect(res.status).toBe(204);
        expect(res.headers["access-control-allow-origin"]).toBe(
          "https://krikbuzz-live-iota-ten.vercel.app"
        );
        expect(res.headers["access-control-allow-credentials"]).toBe("true");
        expect(res.headers["access-control-allow-methods"]).toContain("POST");

        const blocked = await request(app)
          .options("/api/auth/signup")
          .set("Origin", "https://evil.example.com")
          .set("Access-Control-Request-Method", "POST")
          .set("Access-Control-Request-Headers", "content-type");

        expect(blocked.headers["access-control-allow-origin"]).toBeUndefined();
      } finally {
        env.CORS_ORIGIN = orig;
      }
    } finally {
      process.env.CORS_ORIGIN = prevCors;
      process.env.NODE_ENV = prevNodeEnv;
    }
  });
});
