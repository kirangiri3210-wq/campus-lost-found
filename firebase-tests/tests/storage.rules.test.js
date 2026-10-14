import { test, before, after, beforeEach } from "node:test";
import { assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { ref, uploadBytes, deleteObject, getBytes } from "firebase/storage";
import { doc, setDoc } from "firebase/firestore";
import { makeEnv, USERS, ctx } from "./helpers.js";

let env;
const small = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const jpeg = { contentType: "image/jpeg" };
const PATH = "item-images/alice/photo.jpg";

before(async () => { env = await makeEnv(); });
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (c) => {
    await setDoc(doc(c.firestore(), "admins/mod1"), { role: "moderator" });
    await uploadBytes(ref(c.storage(), PATH), small(), jpeg);
  });
});

test("storage: owner can upload a small image to their own folder", async () => {
  await assertSucceeds(uploadBytes(ref(ctx(env, USERS.alice).storage(), "item-images/alice/new.jpg"), small(), jpeg));
});
test("storage: cannot upload into another user's folder", async () => {
  await assertFails(uploadBytes(ref(ctx(env, USERS.bob).storage(), "item-images/alice/evil.jpg"), small(), jpeg));
});
test("storage: new upload over 6 MB is rejected", async () => {
  await assertFails(uploadBytes(ref(ctx(env, USERS.alice).storage(), "item-images/alice/big.jpg"), new Uint8Array(6 * 1024 * 1024 + 1), jpeg));
});
test("storage: non-image upload is rejected", async () => {
  await assertFails(uploadBytes(ref(ctx(env, USERS.alice).storage(), "item-images/alice/a.txt"), small(), { contentType: "text/plain" }));
});
test("storage: overwriting an existing file with a non-image is rejected", async () => {
  await assertFails(uploadBytes(ref(ctx(env, USERS.alice).storage(), PATH), small(), { contentType: "text/html" }));
});
test("storage: overwriting an existing file with an oversized image is rejected", async () => {
  await assertFails(uploadBytes(ref(ctx(env, USERS.alice).storage(), PATH), new Uint8Array(6 * 1024 * 1024 + 1), jpeg));
});
test("storage: overwriting an existing file with a valid image is allowed", async () => {
  await assertSucceeds(uploadBytes(ref(ctx(env, USERS.alice).storage(), PATH), small(), jpeg));
});
test("storage: signed-in users can read photos; signed-out cannot", async () => {
  await assertSucceeds(getBytes(ref(ctx(env, USERS.bob).storage(), PATH)));
  await assertFails(getBytes(ref(env.unauthenticatedContext().storage(), PATH)));
});
test("storage: another regular user cannot delete the photo", async () => {
  await assertFails(deleteObject(ref(ctx(env, USERS.bob).storage(), PATH)));
});
test("storage: old hardcoded moderator email WITHOUT admin doc cannot delete", async () => {
  await assertFails(deleteObject(ref(ctx(env, USERS.oldAdminEmail, false).storage(), PATH)));
});
test("storage: moderator (admins/{uid}) can delete another user's photo", async () => {
  await assertSucceeds(deleteObject(ref(ctx(env, USERS.mod).storage(), PATH)));
});
test("storage: unverified moderator email cannot delete another user's photo", async () => {
  await assertFails(deleteObject(ref(ctx(env, USERS.mod, false).storage(), PATH)));
});
test("storage: owner can delete their own photo", async () => {
  await assertSucceeds(deleteObject(ref(ctx(env, USERS.alice).storage(), PATH)));
});
