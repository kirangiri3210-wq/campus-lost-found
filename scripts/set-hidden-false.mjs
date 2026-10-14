#!/usr/bin/env node
/**
 * Backfill `hidden: false` on Firestore items that are missing the field.
 *
 * Default is a dry run (no writes). Pass --apply to write.
 *
 * Usage (from repo root, with a service account that can read/write items):
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/serviceAccount.json node scripts/set-hidden-false.mjs
 *   GOOGLE_APPLICATION_CREDENTIALS=/path/to/serviceAccount.json node scripts/set-hidden-false.mjs --apply
 *
 * Do not run this against production unless you intend to migrate live data.
 */
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const apply = process.argv.includes("--apply");

initializeApp({ credential: applicationDefault() });
const db = getFirestore();

const snap = await db.collection("items").get();
const missing = snap.docs.filter((d) => !Object.prototype.hasOwnProperty.call(d.data(), "hidden"));

console.log(`Scanned ${snap.size} items; ${missing.length} missing hidden.`);
for (const d of missing) {
  console.log(`  ${d.id}`);
}

if (!apply) {
  console.log("Dry run only. Re-run with --apply to set hidden: false on those documents.");
  process.exit(0);
}

const batchSize = 400;
for (let i = 0; i < missing.length; i += batchSize) {
  const batch = db.batch();
  for (const d of missing.slice(i, i + batchSize)) {
    batch.update(d.ref, { hidden: false });
  }
  await batch.commit();
}
console.log(`Updated ${missing.length} items to hidden: false.`);
