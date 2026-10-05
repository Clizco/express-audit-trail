export const DEFAULT_REDACT = [
  "password",
  "passwd",
  "token",
  "accessToken",
  "refreshToken",
  "secret",
  "authorization",
  "apiKey",
];

/**
 * Returns a JSON-safe copy of `value` without redacted keys.
 * Key matching is case-insensitive and also catches keys that contain a
 * redacted word (e.g. `user_password`).
 */
export function sanitize(value: unknown, redact: string[]): unknown {
  const needles = redact.map((key) => key.toLowerCase());
  const isRedacted = (key: string) => {
    const lower = key.toLowerCase();
    return needles.some((needle) => lower.includes(needle));
  };

  const walk = (input: unknown): unknown => {
    if (input === undefined || input === null) return input ?? null;
    if (input instanceof Date) return input.toISOString();
    if (typeof Buffer !== "undefined" && Buffer.isBuffer(input)) return `[buffer:${input.length}]`;
    if (Array.isArray(input)) return input.map(walk);
    if (typeof input === "object") {
      const cleaned: Record<string, unknown> = {};
      for (const [key, nested] of Object.entries(input)) {
        if (isRedacted(key) || nested === undefined) continue;
        cleaned[key] = walk(nested);
      }
      return cleaned;
    }
    return input;
  };

  return walk(value);
}
