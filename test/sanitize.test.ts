import { describe, expect, it } from "vitest";
import { DEFAULT_REDACT, sanitize } from "../src/index.js";

const keysAfter = (input: Record<string, unknown>, redact = DEFAULT_REDACT) =>
  Object.keys(sanitize(input, redact) as Record<string, unknown>);

describe("sanitize", () => {
  it("redacts keys that contain a sensitive word, in any naming style", () => {
    const input = {
      password: 1,
      user_password: 1,
      userPassword: 1,
      PASSWORD_HASH: 1,
      accessToken: 1,
      access_token: 1,
      accesstoken: 1,
      refreshTokens: 1,
      "x-api-key": 1,
      apikey: 1,
      api_key: 1,
      authorization: 1,
      clientSecret: 1,
      cookie: 1,
      cookies: 1,
      cardNumber: 1,
      cvv: 1,
      privateKey: 1,
      name: 1,
    };

    expect(keysAfter(input)).toEqual(["name"]);
  });

  it("keeps keys where the sensitive word is only part of a longer word", () => {
    const input = { secretary: 1, tokenizer: 1, passwordless: 1, name: 1 };

    expect(keysAfter(input)).toEqual(["secretary", "tokenizer", "passwordless", "name"]);
  });

  it("redacts custom keys with the same word matching", () => {
    expect(keysAfter({ pin: 1, user_pin: 1, spinner: 1 }, ["pin"])).toEqual(["spinner"]);
  });

  it("walks nested objects and arrays, and converts dates and buffers", () => {
    const result = sanitize(
      {
        list: [{ token: "x", id: 1 }],
        at: new Date("2026-01-01T00:00:00Z"),
        file: Buffer.from("abc"),
        skipped: undefined,
      },
      DEFAULT_REDACT,
    );

    expect(result).toEqual({
      list: [{ id: 1 }],
      at: "2026-01-01T00:00:00.000Z",
      file: "[buffer:3]",
    });
  });
});
