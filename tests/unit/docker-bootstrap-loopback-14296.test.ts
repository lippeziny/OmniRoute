import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// A container bridge / hosted-ingress peer must never be reclassified as
// loopback. The narrow first-run password endpoint is available remotely;
// its route handler requires a password and keeps management login enabled.
// Other onboarding writes and spawn-capable local-only routes stay protected.

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-docker-loopback-"));
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.API_KEY_SECRET = "test-api-key-secret";

const core = await import("../../src/lib/db/core.ts");
const { updateSettings } = await import("../../src/lib/db/settings.ts");
const apiAuth = await import("../../src/shared/utils/apiAuth.ts");
const { PEER_IP_HEADER, VIA_PROXY_HEADER } = await import("../../src/server/authz/headers.ts");

const TEST_PEER_STAMP_TOKEN = "docker-loopback-test-peer-stamp-token";

async function resetStorage() {
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  fs.mkdirSync(TEST_DATA_DIR, { recursive: true });
  delete process.env.INITIAL_PASSWORD;
  delete process.env.OMNIROUTE_PEER_STAMP_TOKEN;
}

/** Mirrors the real pipeline: the custom server stamps the real TCP peer it saw. */
function stampedPeerRequest(url: string, peerIp: string, init: RequestInit = {}): Request {
  process.env.OMNIROUTE_PEER_STAMP_TOKEN = TEST_PEER_STAMP_TOKEN;
  const headers = new Headers(init.headers);
  headers.set(PEER_IP_HEADER, `${TEST_PEER_STAMP_TOKEN}|${peerIp}`);
  headers.set(VIA_PROXY_HEADER, `${TEST_PEER_STAMP_TOKEN}|0`);
  return new Request(url, { ...init, headers });
}

test.beforeEach(async () => {
  await resetStorage();
});

test.after(() => {
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  delete process.env.DATA_DIR;
  delete process.env.API_KEY_SECRET;
  delete process.env.INITIAL_PASSWORD;
  delete process.env.OMNIROUTE_PEER_STAMP_TOKEN;
});

test("a container bridge peer stays remote while the first-run password endpoint is reachable", async () => {
  await updateSettings({ requireLogin: true, password: "" });

  const dockerGatewayPeer = "172.17.0.1";

  const onDashboard = stampedPeerRequest("http://localhost/dashboard", dockerGatewayPeer);
  const onSettingsPatch = stampedPeerRequest("http://localhost/api/settings", dockerGatewayPeer, {
    method: "PATCH",
  });
  const onRequireLoginPost = stampedPeerRequest(
    "http://localhost/api/settings/require-login",
    dockerGatewayPeer,
    { method: "POST" }
  );

  const trueLoopback = stampedPeerRequest("http://localhost/dashboard", "127.0.0.1");
  assert.equal(
    await apiAuth.isAuthRequired(trueLoopback),
    false,
    "sanity: a real 127.0.0.1 peer must stay in the fresh-install bootstrap window"
  );

  assert.equal(
    await apiAuth.isAuthRequired(onDashboard),
    true,
    "a Docker port-forwarded peer (docker0 bridge gateway) must NEVER be treated as " +
      "loopback for /dashboard — that would open it to any client of the published port"
  );
  assert.equal(
    await apiAuth.isAuthRequired(onSettingsPatch),
    true,
    "the setupComplete PATCH must stay auth-required for a non-loopback peer with no " +
      "terminal token presented"
  );
  assert.equal(
    await apiAuth.isAuthRequired(onRequireLoginPost),
    false,
    "the first-run password endpoint must be reachable without a terminal token"
  );
});
