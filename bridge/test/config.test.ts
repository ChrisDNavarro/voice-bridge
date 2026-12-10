import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { ConfigError, isUnspecifiedAddress, loadConfig, parseConfig } from "../src/config.js";

const TOKEN = "a".repeat(43);
const DIR = path.resolve("C:\\projects\\demo");
const exists = () => true;

function good(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    host: "127.0.0.1",
    port: 8765,
    token: TOKEN,
    session: { id: "3f2b1c9e-1234-4abc-9def-0123456789ab", projectDir: DIR },
    ...overrides,
  };
}

function rejects(raw: unknown, pattern: RegExp, dirExists: (d: string) => boolean = exists): void {
  assert.throws(
    () => parseConfig(raw, { dirExists, logDir: "x" }),
    (err: unknown) => {
      assert.ok(err instanceof ConfigError, "expected ConfigError");
      assert.match(err.message, pattern);
      assert.ok(!err.message.includes(TOKEN), "error message must not include the token");
      return true;
    },
  );
}

describe("parseConfig", () => {
  it("accepts a valid config and applies defaults", () => {
    const c = parseConfig(good(), { dirExists: exists, logDir: "logs" });
    assert.equal(c.host, "127.0.0.1");
    assert.equal(c.port, 8765);
    assert.equal(c.token, TOKEN);
    assert.equal(c.session?.projectDir, path.normalize(DIR));
    assert.equal(c.requestTimeoutMs, 300_000);
    assert.equal(c.logText, false);
    assert.equal(c.logDir, "logs");
  });

  it("accepts a Tailscale IPv4 and optional fields", () => {
    const c = parseConfig(good({ host: "100.101.102.103", requestTimeoutMs: 60_000, logText: true }), {
      dirExists: exists,
    });
    assert.equal(c.host, "100.101.102.103");
    assert.equal(c.requestTimeoutMs, 60_000);
    assert.equal(c.logText, true);
  });

  for (const host of ["0.0.0.0", "::", "[::]", "0:0:0:0:0:0:0:0", "::0", "::ffff:0.0.0.0"]) {
    it(`refuses to bind all interfaces: ${host}`, () => rejects(good({ host }), /all interfaces/));
  }

  it("requires host", () => rejects(good({ host: undefined }), /"host" is required/));
  it("rejects an empty host", () => rejects(good({ host: "  " }), /"host" is required/));
  it("rejects hostnames (IP literal only)", () => rejects(good({ host: "my-pc.local" }), /must be an IP address/));

  for (const port of [0, 70000, 87.5, "8765", undefined]) {
    it(`rejects port ${String(port)}`, () => rejects(good({ port }), /"port"/));
  }

  it("requires token", () => rejects(good({ token: undefined }), /"token" is required/));
  it("rejects a short token", () => rejects(good({ token: "short-token" }), /too short/));
  it("rejects the placeholder token", () =>
    rejects(good({ token: "REPLACE_WITH_OUTPUT_OF_npm_run_gen-token" }), /placeholder/));

  it("allows leaving out session (starts in chat)", () => {
    const c = parseConfig(good({ session: undefined }), { dirExists: exists, logDir: "x" });
    assert.equal(c.session, undefined);
    assert.deepEqual(c.denyDirs, []);
  });
  it("accepts denyDirs", () => {
    const c = parseConfig(good({ session: undefined, denyDirs: ["C:\\Work", "D:\\Clients\\"] }), { dirExists: exists, logDir: "x" });
    assert.deepEqual(c.denyDirs, [path.normalize("C:\\Work"), path.normalize("D:\\Clients\\")]);
  });
  it("rejects relative denyDirs", () => rejects(good({ denyDirs: ["work"] }), /denyDirs/));
  it("rejects a non-list denyDirs", () => rejects(good({ denyDirs: "C:\\Work" }), /denyDirs/));
  it("rejects a session inside denyDirs", () => rejects(good({ denyDirs: [path.dirname(DIR)] }), /denyDirs/));
  it("rejects a bad session id", () => rejects(good({ session: { id: "x y", projectDir: DIR } }), /session\.id/));
  it("requires projectDir", () => rejects(good({ session: { id: "abcdef12-3456" } }), /projectDir" is required/));
  it("rejects a relative projectDir", () =>
    rejects(good({ session: { id: "abcdef12-3456", projectDir: "relative\\dir" } }), /absolute/));
  it("rejects a missing projectDir folder", () => rejects(good(), /does not exist/, () => false));

  it("rejects a tiny timeout", () => rejects(good({ requestTimeoutMs: 5 }), /requestTimeoutMs/));
  it("rejects a non-boolean logText", () => rejects(good({ logText: "yes" }), /logText/));
  it("rejects non-objects", () => {
    rejects(null, /JSON object/);
    rejects([], /JSON object/);
    rejects("x", /JSON object/);
  });
});

describe("isUnspecifiedAddress", () => {
  it("allows loopback and Tailscale addresses", () => {
    for (const h of ["127.0.0.1", "::1", "100.64.0.1", "fd7a:115c:a1e0::1"]) {
      assert.equal(isUnspecifiedAddress(h), false, h);
    }
  });
});

describe("loadConfig", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "vb-config-"));
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("loads a file, including one with a UTF-8 BOM", () => {
    const file = path.join(dir, "bom.json");
    writeFileSync(file, "\uFEFF" + JSON.stringify(good({ session: { id: "abcdef12-3456", projectDir: dir } })));
    const c = loadConfig(file);
    assert.equal(c.session?.projectDir, path.normalize(dir));
  });

  it("reports a missing file", () => {
    assert.throws(() => loadConfig(path.join(dir, "nope.json")), /not found/);
  });

  it("reports invalid JSON without echoing file contents", () => {
    const file = path.join(dir, "bad.json");
    writeFileSync(file, `{ "token": "${TOKEN}", oops }`);
    assert.throws(
      () => loadConfig(file),
      (err: unknown) => {
        assert.ok(err instanceof ConfigError);
        assert.match(err.message, /not valid JSON/);
        assert.ok(!err.message.includes(TOKEN));
        return true;
      },
    );
  });
});
