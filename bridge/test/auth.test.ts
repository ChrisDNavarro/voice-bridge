import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractBearerToken, isAuthorized, tokensMatch } from "../src/auth.js";

const TOKEN = "Zx9-q_" + "k".repeat(37);

describe("tokensMatch", () => {
  it("matches the exact token", () => assert.equal(tokensMatch(TOKEN, TOKEN), true));
  it("rejects a different token of the same length", () =>
    assert.equal(tokensMatch(TOKEN.slice(0, -1) + "j", TOKEN), false));
  it("rejects a prefix or a longer token", () => {
    assert.equal(tokensMatch(TOKEN.slice(0, 10), TOKEN), false);
    assert.equal(tokensMatch(TOKEN + "x", TOKEN), false);
  });
  it("rejects missing or empty tokens", () => {
    assert.equal(tokensMatch(undefined, TOKEN), false);
    assert.equal(tokensMatch(null, TOKEN), false);
    assert.equal(tokensMatch("", TOKEN), false);
    assert.equal(tokensMatch("", ""), false);
  });
  it("is case-sensitive", () => assert.equal(tokensMatch(TOKEN.toUpperCase(), TOKEN), false));
});

describe("extractBearerToken", () => {
  it("reads a Bearer header", () => assert.equal(extractBearerToken(`Bearer ${TOKEN}`), TOKEN));
  it("accepts a lowercase scheme", () => assert.equal(extractBearerToken(`bearer ${TOKEN}`), TOKEN));
  it("rejects other schemes and junk", () => {
    assert.equal(extractBearerToken(`Basic ${TOKEN}`), undefined);
    assert.equal(extractBearerToken(TOKEN), undefined);
    assert.equal(extractBearerToken("Bearer"), undefined);
    assert.equal(extractBearerToken("Bearer a b"), undefined);
    assert.equal(extractBearerToken(undefined), undefined);
    assert.equal(extractBearerToken(["Bearer x"]), undefined);
  });
});

describe("isAuthorized", () => {
  it("accepts the right token and rejects the wrong one", () => {
    assert.equal(isAuthorized(`Bearer ${TOKEN}`, TOKEN), true);
    assert.equal(isAuthorized("Bearer wrong", TOKEN), false);
    assert.equal(isAuthorized(undefined, TOKEN), false);
  });
});
