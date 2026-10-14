import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";

export const PROJECT_ID = "demo-campus-lost-found";
const root = fileURLToPath(new URL("../../", import.meta.url));

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error("Emulators not running. Use `npm test` (it starts them for you).");
}

export async function makeEnv() {
  return initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(root + "firestore.rules", "utf8") },
    storage: { rules: readFileSync(root + "storage.rules", "utf8") },
  });
}

export const USERS = {
  alice: { uid: "alice", email: "alice@smsu.edu" },
  bob: { uid: "bob", email: "bob@smsu.edu" },
  mallory: { uid: "mallory", email: "mallory@smsu.edu" },
  mod: { uid: "mod1", email: "lostandfound@smsu.edu" },
  // Same moderator email, used with email_verified: false in tests.
  oldAdminEmail: { uid: "imposter", email: "lostandfound@smsu.edu" },
  gmail: { uid: "gina", email: "gina@gmail.com" },
  outsider: { uid: "eve", email: "eve@yahoo.com" },
};

export const ctx = (env, u, verified = true) =>
  env.authenticatedContext(u.uid, { email: u.email, email_verified: verified });
