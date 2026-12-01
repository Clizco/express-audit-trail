export const DEFAULT_REDACT = [
  "password",
  "passwd",
  "token",
  "accessToken",
  "refreshToken",
  "secret",
  "authorization",
  "apiKey",
  "privateKey",
  "cookie",
  "cardNumber",
  "cvv",
];

/**
 * Splits a key into lowercase words, whatever its naming style:
 * `userPassword`, `user_password`, `x-api-key`, `PASSWORD_HASH`, `APIKey`.
 */
function words(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Builds a matcher that tells whether a key contains one of `redact` as whole words.
 *
 * The key's words are joined in every run of consecutive words and compared to each
 * redacted term with its own separators removed, so `apiKey` matches `api_key`,
 * `x-api-key` and `apikey`, while `secret` does not match `secretary`.
 * A trailing "s" is accepted (`tokens`, `cookies`).
 */
function redactMatcher(redact: string[]): (key: string) => boolean {
  const needles = new Set(redact.map((term) => words(term).join("")).filter(Boolean));
  const cache = new Map<string, boolean>();

  return (key) => {
    const cached = cache.get(key);
    if (cached !== undefined) return cached;

    const parts = words(key);
    let match = false;
    for (let start = 0; start < parts.length && !match; start++) {
      let joined = "";
      for (let end = start; end < parts.length; end++) {
        joined += parts[end];
        if (needles.has(joined) || (joined.endsWith("s") && needles.has(joined.slice(0, -1)))) {
          match = true;
          break;
        }
      }
    }

    if (cache.size < 1000) cache.set(key, match);
    return match;
  };
}

/**
 * Returns a JSON-safe copy of `value` without redacted keys.
 * A key is removed when it contains a redacted term as whole words, in any naming
 * style and case: `password` removes `user_password` and `userPassword`, not `passwordless`.
 */
export function sanitize(value: unknown, redact: string[]): unknown {
  const isRedacted = redactMatcher(redact);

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
