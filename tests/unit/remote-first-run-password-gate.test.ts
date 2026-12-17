import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-remote-first-run-"));
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.API_KEY_SECRET = "remote-first-run-test-api-key-secret";

const ORIGINAL_ENV = {
  initialPassword: process.env.INITIAL_PASSWORD,
  peerStampToken: process.env.OMNIROUTE_PEER_STAMP_TOKEN,
};

const core = await import("../../src/lib/db/core.ts");
const settingsDb = await import("../../src/lib/db/settings.ts");
const apiAuth = await import("../../src/shared/utils/apiAuth.ts");
const managementPassword = await import("../../src/lib/auth/managementPassword.ts");
const loginSettingsRoute = await import("../../src/app/api/settings/require-login/route.ts");
const { PEER_IP_HEADER, VIA_PROXY_HEADER } = await import("../../src/server/authz/headers.ts");

const PEER_STAMP_TOKEN = "remote-first-run-peer-stamp-token";
const REMOTE_PEER = "203.0.113.25";

async function resetStorage() {
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  fs.mkdirSync(TEST_DATA_DIR, { recursive: true });
  process.env.OMNIROUTE_PEER_STAMP_TOKEN = PEER_STAMP_TOKEN;
  delete process.env.INITIAL_PASSWORD;
  await settingsDb.updateSettings({
    requireLogin: true,
    password: "",
    setupComplete: false,
    oidcEnabled: false,
  });
}

function stampedRequest(
  pathname: string,
  method: string,
  peerIp: string,
  body?: Record<string, unknown>,
  hostname = "omniroute.example.com"
): Request {
  const headers = new Headers({
    [PEER_IP_HEADER]: `${PEER_STAMP_TOKEN}|${peerIp}`,
    [VIA_PROXY_HEADER]: `${PEER_STAMP_TOKEN}|0`,
    "content-type": "application/json",
  });
  return new Request(`http://${hostname}${pathname}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test.beforeEach(async () => {
  await resetStorage();
});

test.after(() => {
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  delete process.env.DATA_DIR;
  delete process.env.API_KEY_SECRET;
  if (ORIGINAL_ENV.initialPassword === undefined) delete process.env.INITIAL_PASSWORD;
  else process.env.INITIAL_PASSWORD = ORIGINAL_ENV.initialPassword;
  if (ORIGINAL_ENV.peerStampToken === undefined) delete process.env.OMNIROUTE_PEER_STAMP_TOKEN;
  else process.env.OMNIROUTE_PEER_STAMP_TOKEN = ORIGINAL_ENV.peerStampToken;
});

test("remote first-run password endpoint is reachable without a terminal code", async () => {
  const request = stampedRequest("/api/settings/require-login", "POST", REMOTE_PEER, {
    requireLogin: true,
    password: "Northflank-Setup-Password",
  });

  assert.equal(await apiAuth.isAuthRequired(request), false);
  assert.equal(
    await apiAuth.isAuthRequired(stampedRequest("/dashboard", "GET", REMOTE_PEER)),
    true,
    "the dashboard itself remains protected during first-run setup"
  );
  assert.equal(
    await apiAuth.isAuthRequired(stampedRequest("/api/settings", "PATCH", REMOTE_PEER, {
      setupComplete: true,
    })),
    true,
    "general settings writes remain protected"
  );
});

test("remote first-run setup sets a password and leaves management login enabled", async () => {
  const password = "Northflank-Setup-Password";
  const response = await loginSettingsRoute.POST(
    stampedRequest("/api/settings/require-login", "POST", REMOTE_PEER, {
      requireLogin: true,
      password,
    })
  );

  assert.equal(response.status, 200);
  const settings = await settingsDb.getSettings();
  assert.equal(settings.requireLogin, true);
  assert.notEqual(settings.password, password);
  assert.equal(typeof settings.password, "string");
  assert.equal(
    await managementPassword.verifyManagementPassword(password, settings.password as string),
    true
  );

  assert.equal(
    await apiAuth.isAuthRequired(stampedRequest("/dashboard", "GET", REMOTE_PEER)),
    true,
    "after the initial password is set, unauthenticated remote dashboard access is blocked"
  );
});

test("remote first-run setup cannot disable management login", async () => {
  const response = await loginSettingsRoute.POST(
    stampedRequest("/api/settings/require-login", "POST", REMOTE_PEER, {
      requireLogin: false,
    })
  );

  assert.equal(response.status, 403);
  const body = (await response.json()) as { error?: string };
  assert.match(body.error || "", /must set a management password and keep login enabled/i);
  const settings = await settingsDb.getSettings();
  assert.equal(settings.requireLogin, true);
  assert.equal(settings.password, "");
});

test("a real loopback operator can still choose to skip password setup", async () => {
  const response = await loginSettingsRoute.POST(
    stampedRequest("/api/settings/require-login", "POST", "127.0.0.1", {
      requireLogin: false,
    }, "localhost")
  );

  assert.equal(response.status, 200);
  const settings = await settingsDb.getSettings();
  assert.equal(settings.requireLogin, false);
});
