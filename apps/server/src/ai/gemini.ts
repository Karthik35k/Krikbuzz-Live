import { GoogleGenerativeAI } from "@google/generative-ai";
import { env } from "../config/env.js";

let cachedClient: GoogleGenerativeAI | null = null;
let cachedKey: string | null = null;

function getClient(): GoogleGenerativeAI | null {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenerativeAI(apiKey);
    cachedKey = apiKey;
  }
  return cachedClient;
}

export function isGeminiEnabled(): boolean {
  return Boolean(env.GEMINI_API_KEY?.trim());
}

export async function generateWithGemini(
  prompt: string,
  options: { timeoutMs?: number; maxOutputTokens?: number; temperature?: number } = {}
): Promise<string | null> {
  const client = getClient();
  if (!client) return null;

  const timeoutMs = options.timeoutMs ?? 5000;
  const model = client.getGenerativeModel({
    model: env.GEMINI_MODEL || "gemini-2.0-flash",
    generationConfig: {
      maxOutputTokens: options.maxOutputTokens ?? 180,
      temperature: options.temperature ?? 0.3,
    },
  });

  let timeoutHandle: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      model.generateContent(prompt),
      new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => reject(new Error("Gemini request timed out")), timeoutMs);
      }),
    ]);
    const text = result.response.text()?.trim();
    return text && text.length > 0 ? text : null;
  } catch (error) {
    if (env.NODE_ENV !== "test") {
      console.warn(
        "Gemini fallback triggered:",
        error instanceof Error ? error.message : String(error)
      );
    }
    return null;
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}
