import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-low-resource-db-"));
const ENV_KEYS = ["DATA_DIR", "API_KEY_SECRET", "OMNIROUTE_LOW_RESOURCE_MODE"] as const;
const ORIGINAL_ENV = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

process.env.DATA_DIR = TEST_DATA_DIR;
process.env.API_KEY_SECRET = "low-resource-db-test-secret";
process.env.OMNIROUTE_LOW_RESOURCE_MODE = "1";

const core = await import("../../src/lib/db/core.ts");

test("low-resource mode caps SQLite cache, temp storage and mmap", () => {
  const db = core.getDbInstance();

  assert.equal(db.pragma("cache_size", { simple: true }), -8192, "cache is capped at 8 MiB");
  assert.equal(db.pragma("temp_store", { simple: true }), 1, "temporary tables use disk");
  const mmapSize = Number(db.pragma("mmap_size", { simple: true }));
  assert.ok(mmapSize <= 16 * 1024 * 1024, `mmap window must be at most 16 MiB, got ${mmapSize}`);
});

test.after(() => {
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  for (const key of ENV_KEYS) {
    const value = ORIGINAL_ENV[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
