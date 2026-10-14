// Exercises the same Firebase Auth calls the app uses for email verification
// (createUser -> sendEmailVerification -> reload -> getIdToken(true)) against
// the Auth EMULATOR. Verification links are read from the emulator, not email.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { initializeApp, deleteApp } from "firebase/app";
import {
  getAuth, connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendEmailVerification, applyActionCode, reload, signOut,
} from "firebase/auth";
import { PROJECT_ID } from "./helpers.js";

const HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
let app, auth;

before(async () => {
  assert.ok(HOST, "Auth emulator not running");
  app = initializeApp({ apiKey: "demo-key", projectId: PROJECT_ID }, "auth-tests");
  auth = getAuth(app);
  connectAuthEmulator(auth, `http://${HOST}`, { disableWarnings: true });
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: "DELETE" });
});
after(async () => { await deleteApp(app); });

const latestVerifyCode = async (email) => {
  const res = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT_ID}/oobCodes`);
  const { oobCodes } = await res.json();
  const codes = oobCodes.filter((c) => c.email === email && c.requestType === "VERIFY_EMAIL");
  return codes.at(-1)?.oobCode;
};
const unique = (p) => `${p}-${Date.now()}@smsu.edu`;

test("new account starts unverified (app shows the Verify screen)", async () => {
  const cred = await createUserWithEmailAndPassword(auth, unique("new"), "pass1234");
  assert.equal(cred.user.emailVerified, false);
  const t = await cred.user.getIdTokenResult();
  assert.equal(t.claims.email_verified, false);
  await signOut(auth);
});

test("new account: verification email -> link -> reload -> verified, and token claim updates", async () => {
  const email = unique("flow");
  const cred = await createUserWithEmailAndPassword(auth, email, "pass1234");
  await sendEmailVerification(cred.user);
  const code = await latestVerifyCode(email);
  assert.ok(code, "a VERIFY_EMAIL code was issued");
  // Before clicking the link, "I've verified" must still report unverified.
  await reload(cred.user);
  assert.equal(cred.user.emailVerified, false);
  await applyActionCode(auth, code);
  await reload(cred.user);
  assert.equal(cred.user.emailVerified, true);
  const before = await cred.user.getIdTokenResult(false);
  const after = await cred.user.getIdTokenResult(true); // what checkVerification() does
  assert.equal(after.claims.email_verified, true);
  // Documented: without a forced refresh the cached token can still say false.
  console.log(`  cached token email_verified=${before.claims.email_verified}, refreshed=${after.claims.email_verified}`);
  await signOut(auth);
});

test("existing unverified account: signs in, is still unverified, can resend and verify", async () => {
  const email = unique("existing");
  await createUserWithEmailAndPassword(auth, email, "pass1234");
  await signOut(auth);
  const cred = await signInWithEmailAndPassword(auth, email, "pass1234");
  assert.equal(cred.user.emailVerified, false);
  await sendEmailVerification(cred.user); // "Resend" button
  await sendEmailVerification(cred.user); // pressed twice
  const code = await latestVerifyCode(email);
  assert.ok(code);
  await applyActionCode(auth, code);
  await reload(cred.user);
  assert.equal(cred.user.emailVerified, true);
  await signOut(auth);
});

test("existing verified account: signs in already verified (no Verify screen)", async () => {
  const email = unique("verified");
  const cred = await createUserWithEmailAndPassword(auth, email, "pass1234");
  await sendEmailVerification(cred.user);
  await applyActionCode(auth, await latestVerifyCode(email));
  await signOut(auth);
  const again = await signInWithEmailAndPassword(auth, email, "pass1234");
  assert.equal(again.user.emailVerified, true);
  await signOut(auth);
});
