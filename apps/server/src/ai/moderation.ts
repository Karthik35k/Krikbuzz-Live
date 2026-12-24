import { generateWithGemini } from "./gemini.js";

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
  provider: "deterministic" | "gemini";
}

const ABUSIVE_PATTERNS: RegExp[] = [
  /\b(fuck|fucking|fucker|shit|bullshit|bitch|bastard|asshole|dickhead|cunt|slut|whore)\b/i,
  /\b(motherfucker|mf|stfu|gtfo|kys)\b/i,
  /\b(kill\s+yourself|die\s+you|i\s+will\s+kill|burn\s+in\s+hell)\b/i,
  /\b(idiot|moron|stupid\s+(?:idiot|fan|player|umpire)|dumbass|retard|trash\s+human|loser\s+die)\b/i,
  /\b(nigger|nigga|faggot|chink|paki|spic)\b/i,
  /\b(cheat|scam\s*link|free\s*crypto|buy\s+viagra|dm\s+for\s+odds|betting\s+tip)\b/i,
  /\b(rape|terrorist|bomb\s+the\s+stadium)\b/i,
];

function normalizeForModeration(input: string): string {
  return input
    .toLowerCase()
    .replace(/0/g, "o")
    .replace(/1/g, "i")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/5/g, "s")
    .replace(/@/g, "a")
    .replace(/\$/g, "s")
    .replace(/[*_.]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function deterministicModerate(text: string): ModerationResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return { allowed: false, reason: "Message cannot be empty.", provider: "deterministic" };
  }

  const rawLower = trimmed.toLowerCase();
  const normalized = normalizeForModeration(trimmed);

  for (const pattern of ABUSIVE_PATTERNS) {
    if (pattern.test(rawLower) || pattern.test(normalized)) {
      return {
        allowed: false,
        reason: "Message blocked by moderation: abusive, hateful, or harmful language is not allowed.",
        provider: "deterministic",
      };
    }
  }

  // Excessive shouting / spam repetition check
  if (/(.)\1{9,}/.test(trimmed)) {
    return {
      allowed: false,
      reason: "Message blocked by moderation: repetitive spam detected.",
      provider: "deterministic",
    };
  }

  return { allowed: true, provider: "deterministic" };
}

export async function moderateChatMessage(text: string): Promise<ModerationResult> {
  // Always run fast, deterministic filter first
  const localCheck = deterministicModerate(text);
  if (!localCheck.allowed) {
    return localCheck;
  }

  // Optional Gemini check for nuanced abuse/harassment
  const prompt = [
    "You are a sports fan chat moderator.",
    "Decide if the following cricket fan chat message contains abuse, harassment, slurs, threats, or spam.",
    "Friendly banter like 'What a six!', 'Bowler got smashed', 'Poor shot', or 'Come on Mumbai!' is ALLOWED.",
    'Reply ONLY with JSON: {"allowed":true} or {"allowed":false,"reason":"short reason"}',
    `Message: ${JSON.stringify(text)}`,
  ].join("\n");

  const response = await generateWithGemini(prompt, {
    timeoutMs: 3000,
    maxOutputTokens: 60,
    temperature: 0,
  });

  if (response) {
    try {
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as { allowed?: boolean; reason?: string };
        if (parsed.allowed === false) {
          return {
            allowed: false,
            reason:
              parsed.reason?.trim() ||
              "Message blocked by AI moderation for violating community guidelines.",
            provider: "gemini",
          };
        }
        return { allowed: true, provider: "gemini" };
      }
    } catch {
      // Fall back to deterministic ALLOW if Gemini returns malformed JSON
    }
  }

  return localCheck;
}
