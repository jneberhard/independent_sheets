import test from "node:test";
import assert from "node:assert/strict";
import { canUseApplicationAccount } from "../lib/auth/accountAccess";

const legacy = { id: "legacy", email: "legacy@example.invalid", active: true };

test("exact provider ID can access its active account", () => {
  assert.equal(canUseApplicationAccount(legacy, { id: "legacy", email: legacy.email, emailVerified: false }), true);
});

test("legacy ID requires matching verified provider email", () => {
  assert.equal(canUseApplicationAccount(legacy, { id: "provider", email: legacy.email, emailVerified: true }), true);
  assert.equal(canUseApplicationAccount(legacy, { id: "provider", email: legacy.email, emailVerified: false }), false);
  assert.equal(canUseApplicationAccount(legacy, { id: "provider", email: legacy.email }), false);
  assert.equal(canUseApplicationAccount(legacy, { id: "provider", email: "other@example.invalid", emailVerified: true }), false);
});

test("disabled account is denied even with exact ID or verified matching email", () => {
  const disabled = { ...legacy, active: false };
  assert.equal(canUseApplicationAccount(disabled, { id: "legacy", email: legacy.email, emailVerified: true }), false);
  assert.equal(canUseApplicationAccount(disabled, { id: "provider", email: legacy.email, emailVerified: true }), false);
});
