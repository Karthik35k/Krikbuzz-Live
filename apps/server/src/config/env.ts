import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://postgres:postgres@localhost:5432/krikbuzz_live?schema=public"),
  JWT_SECRET: z
    .string()
    .min(16, "JWT_SECRET must be at least 16 characters")
    .default("dev-only-krikbuzz-live-jwt-secret-change-me"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  ENABLE_SIMULATOR: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? true : v.toLowerCase() !== "false" && v !== "0")),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(200).max(30000).default(2500),
  DEMO_MATCH_ID: z.string().min(1).default("demo"),
  DEMO_TOTAL_OVERS: z.coerce.number().int().min(2).max(50).default(20),
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().optional().default("gemini-2.0-flash"),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(14).default(10),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(overrides: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse(overrides);
  if (!parsed.success) {
    console.error("Invalid environment variables:", parsed.error.flatten().fieldErrors);
    throw new Error("Environment validation failed");
  }
  if (
    parsed.data.NODE_ENV === "production" &&
    parsed.data.JWT_SECRET === "dev-only-krikbuzz-live-jwt-secret-change-me"
  ) {
    throw new Error("JWT_SECRET must be explicitly set in production");
  }
  return parsed.data;
}

export const env = loadEnv();

export function getAllowedOrigins(corsOrigin: string = env.CORS_ORIGIN): string[] {
  return corsOrigin
    .split(",")
    .map((raw) => raw.trim().replace(/^["']+|["']+$/g, "").trim())
    .filter(Boolean)
    .map((entry) => {
      if (entry === "*") return "*";
      try {
        return new URL(entry).origin.toLowerCase();
      } catch {
        return entry.replace(/\/+$/, "").toLowerCase();
      }
    });
}
