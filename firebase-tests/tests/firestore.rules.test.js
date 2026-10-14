import { test, before, after, beforeEach } from "node:test";
import { assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, getDocs, query, where, Timestamp } from "firebase/firestore";
import { makeEnv, USERS, ctx } from "./helpers.js";

let env;
const now = () => Timestamp.now();
const aliceItem = () => ({
  type: "LOST", status: "LOST", title: "Black backpack", description: "North Face, laptop inside",
  category: "Bags & Backpacks", location: "Library", dateLost: "10/01/2026",
  userId: "alice", userEmail: "alice@smsu.edu", imageUrl: "", hidden: false, createdAt: now(),
});
const goodConvo = () => ({
  itemId: "item1", itemTitle: "Black backpack", participants: ["bob", "alice"],
  participantEmails: { bob: "bob@smsu.edu", alice: "alice@smsu.edu" },
  createdAt: now(), updatedAt: now(),
});

before(async () => { env = await makeEnv(); });
after(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, "admins/mod1"), { role: "moderator" });
    await setDoc(doc(db, "items/item1"), aliceItem());
    await setDoc(doc(db, "items/hiddenItem"), { ...aliceItem(), hidden: true });
    await setDoc(doc(db, "conversations/c1"), goodConvo());
  });
});

// ---------- admins/{uid} ----------
test("admins: regular user cannot create their own admin doc", async () => {
  await assertFails(setDoc(doc(ctx(env, USERS.bob).firestore(), "admins/bob"), { role: "moderator" }));
});
test("admins: regular user cannot create an admin doc for someone else", async () => {
  await assertFails(setDoc(doc(ctx(env, USERS.bob).firestore(), "admins/mallory"), { role: "moderator" }));
});
test("admins: regular user cannot modify or delete an existing admin doc", async () => {
  const db = ctx(env, USERS.bob).firestore();
  await assertFails(updateDoc(doc(db, "admins/mod1"), { role: "x" }));
  await assertFails(deleteDoc(doc(db, "admins/mod1")));
});
test("admins: moderator cannot write admin docs from the app either", async () => {
  const db = ctx(env, USERS.mod).firestore();
  await assertFails(setDoc(doc(db, "admins/bob"), { role: "moderator" }));
  await assertFails(deleteDoc(doc(db, "admins/mod1")));
});
test("admins: regular user cannot read someone else's admin doc", async () => {
  await assertFails(getDoc(doc(ctx(env, USERS.bob).firestore(), "admins/mod1")));
});
test("admins: a user can check their own admin status (app startup check)", async () => {
  await assertSucceeds(getDoc(doc(ctx(env, USERS.bob).firestore(), "admins/bob")));
  await assertSucceeds(getDoc(doc(ctx(env, USERS.mod).firestore(), "admins/mod1")));
});
test("admins: unauthenticated users cannot read admin docs", async () => {
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "admins/mod1")));
});

// ---------- moderator actions ----------
test("moderator: can hide a post", async () => {
  await assertSucceeds(updateDoc(doc(ctx(env, USERS.mod).firestore(), "items/item1"), { hidden: true }));
});
test("moderator: can unhide a post", async () => {
  await assertSucceeds(updateDoc(doc(ctx(env, USERS.mod).firestore(), "items/hiddenItem"), { hidden: false }));
});
test("moderator: can delete another user's post", async () => {
  await assertSucceeds(deleteDoc(doc(ctx(env, USERS.mod).firestore(), "items/item1")));
});
test("moderator: old hardcoded email WITHOUT admin doc can no longer hide or delete", async () => {
  const db = ctx(env, USERS.oldAdminEmail, false).firestore();
  await assertFails(updateDoc(doc(db, "items/item1"), { hidden: true }));
  await assertFails(deleteDoc(doc(db, "items/item1")));
});
test("moderator: same moderator email with email_verified false gets no moderator powers", async () => {
  const db = ctx(env, USERS.mod, false).firestore();
  await assertFails(updateDoc(doc(db, "items/item1"), { hidden: true }));
  await assertFails(deleteDoc(doc(db, "items/item1")));
  await assertFails(getDocs(collection(db, "items")));
});
test("moderator: regular user cannot hide another user's post", async () => {
  await assertFails(updateDoc(doc(ctx(env, USERS.bob).firestore(), "items/item1"), { hidden: true }));
});

// ---------- items: owner ----------
test("items: owner can create a valid report", async () => {
  await assertSucceeds(addDoc(collection(ctx(env, USERS.alice).firestore(), "items"), aliceItem()));
});
test("items: cannot create a report that is already hidden", async () => {
  await assertFails(addDoc(collection(ctx(env, USERS.alice).firestore(), "items"), { ...aliceItem(), hidden: true }));
});
test("items: creating with hidden:false is still allowed", async () => {
  await assertSucceeds(addDoc(collection(ctx(env, USERS.alice).firestore(), "items"), { ...aliceItem(), hidden: false }));
});
test("items: create without hidden:false is rejected", async () => {
  const data = aliceItem();
  delete data.hidden;
  await assertFails(addDoc(collection(ctx(env, USERS.alice).firestore(), "items"), data));
});
test("items: cannot create a report as another user", async () => {
  await assertFails(addDoc(collection(ctx(env, USERS.bob).firestore(), "items"), aliceItem()));
});
test("items: create with @gmail.com is allowed", async () => {
  const item = { ...aliceItem(), userId: "gina", userEmail: "gina@gmail.com" };
  await assertSucceeds(addDoc(collection(ctx(env, USERS.gmail).firestore(), "items"), item));
});
test("items: create with a non-campus non-gmail domain is rejected", async () => {
  const item = { ...aliceItem(), userId: "eve", userEmail: "eve@yahoo.com" };
  await assertFails(addDoc(collection(ctx(env, USERS.outsider).firestore(), "items"), item));
});
test("items: owner can edit fields the Edit screen writes", async () => {
  await assertSucceeds(updateDoc(doc(ctx(env, USERS.alice).firestore(), "items/item1"), {
    title: "Black backpack (updated)", description: "d", category: "Bags & Backpacks",
    location: "Library 2nd floor", dateLost: "10/02/2026", imageUrl: "https://example.com/x.jpg",
  }));
});
test("items: owner can mark as recovered", async () => {
  await assertSucceeds(updateDoc(doc(ctx(env, USERS.alice).firestore(), "items/item1"), { status: "RECOVERED" }));
});
test("items: owner cannot unhide a moderator-hidden post", async () => {
  await assertFails(updateDoc(doc(ctx(env, USERS.alice).firestore(), "items/hiddenItem"), { hidden: false }));
});
test("items: owner cannot hide their own post", async () => {
  await assertFails(updateDoc(doc(ctx(env, USERS.alice).firestore(), "items/item1"), { hidden: true }));
});
test("items: owner cannot change userEmail, type, userId or createdAt", async () => {
  const db = ctx(env, USERS.alice).firestore();
  await assertFails(updateDoc(doc(db, "items/item1"), { userEmail: "x@smsu.edu" }));
  await assertFails(updateDoc(doc(db, "items/item1"), { type: "FOUND" }));
  await assertFails(updateDoc(doc(db, "items/item1"), { userId: "bob" }));
  await assertFails(updateDoc(doc(db, "items/item1"), { createdAt: now() }));
});
test("items: owner cannot set an inconsistent status (LOST item -> FOUND)", async () => {
  await assertFails(updateDoc(doc(ctx(env, USERS.alice).firestore(), "items/item1"), { status: "FOUND" }));
});
test("items: owner can still edit text on a hidden post without touching hidden", async () => {
  await assertSucceeds(updateDoc(doc(ctx(env, USERS.alice).firestore(), "items/hiddenItem"), { title: "edited" }));
});
test("items: owner can delete own post; others cannot", async () => {
  await assertFails(deleteDoc(doc(ctx(env, USERS.bob).firestore(), "items/item1")));
  await assertSucceeds(deleteDoc(doc(ctx(env, USERS.alice).firestore(), "items/item1")));
});
test("items: another user cannot edit someone's post", async () => {
  await assertFails(updateDoc(doc(ctx(env, USERS.bob).firestore(), "items/item1"), { title: "spam" }));
});
test("items: public query returns visible posts only", async () => {
  const db = ctx(env, USERS.bob).firestore();
  const snapshot = await assertSucceeds(
    getDocs(query(collection(db, "items"), where("hidden", "==", false)))
  );
  const ids = snapshot.docs.map((d) => d.id);
  if (!ids.includes("item1")) throw new Error("Visible item missing from public query");
  if (ids.includes("hiddenItem")) throw new Error("Hidden item leaked into public query");
});
test("items: another user cannot directly read a hidden post", async () => {
  await assertFails(getDoc(doc(ctx(env, USERS.bob).firestore(), "items/hiddenItem")));
});
test("items: owner can read their own hidden post", async () => {
  await assertSucceeds(getDoc(doc(ctx(env, USERS.alice).firestore(), "items/hiddenItem")));
});
test("items: owner can query their own posts including hidden ones", async () => {
  const db = ctx(env, USERS.alice).firestore();
  const snapshot = await assertSucceeds(
    getDocs(query(collection(db, "items"), where("userId", "==", "alice")))
  );
  const ids = snapshot.docs.map((d) => d.id);
  if (!ids.includes("hiddenItem")) throw new Error("Owner cannot see their hidden post");
});
test("items: moderator can list all items", async () => {
  const snapshot = await assertSucceeds(getDocs(collection(ctx(env, USERS.mod).firestore(), "items")));
  const ids = snapshot.docs.map((d) => d.id);
  if (!ids.includes("hiddenItem")) throw new Error("Moderator unrestricted query missing hidden posts");
});
test("items: another user can directly read a visible post", async () => {
  await assertSucceeds(getDoc(doc(ctx(env, USERS.bob).firestore(), "items/item1")));
});
test("DIAGNOSTIC: regular user cannot query hidden posts", async () => {
  const db = ctx(env, USERS.bob).firestore();
  await assertFails(
    getDocs(query(collection(db, "items"), where("hidden", "==", true)))
  );
});

test("items: unrestricted query must not expose hidden posts", async () => {
  const db = ctx(env, USERS.bob).firestore();
  await assertFails(getDocs(collection(db, "items")));
});
test("items: signed-out users cannot read items", async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDocs(collection(db, "items")));
  await assertFails(getDoc(doc(db, "items/item1")));
});
test("items: legacy document without hidden is gettable but not in hidden==false list", async () => {
  await env.withSecurityRulesDisabled(async (c) => {
    const data = aliceItem();
    delete data.hidden;
    await setDoc(doc(c.firestore(), "items/legacy"), data);
  });
  await assertSucceeds(getDoc(doc(ctx(env, USERS.bob).firestore(), "items/legacy")));
  const snapshot = await getDocs(query(collection(ctx(env, USERS.bob).firestore(), "items"), where("hidden", "==", false)));
  if (snapshot.docs.map((d) => d.id).includes("legacy")) {
    throw new Error("Legacy document without hidden appeared in hidden==false query");
  }
});

// ---------- conversations ----------
test("conversations: valid chat with the item owner is allowed", async () => {
  await assertSucceeds(addDoc(collection(ctx(env, USERS.bob).firestore(), "conversations"), goodConvo()));
});
test("conversations: rejected when item does not exist", async () => {
  await assertFails(addDoc(collection(ctx(env, USERS.bob).firestore(), "conversations"), { ...goodConvo(), itemId: "nope" }));
});
test("conversations: rejected when other participant is not the item owner", async () => {
  await assertFails(addDoc(collection(ctx(env, USERS.bob).firestore(), "conversations"), {
    ...goodConvo(), participants: ["bob", "mallory"], participantEmails: { bob: "bob@smsu.edu", mallory: "mallory@smsu.edu" },
  }));
});
test("conversations: owner cannot start a chat with themselves", async () => {
  await assertFails(addDoc(collection(ctx(env, USERS.alice).firestore(), "conversations"), {
    ...goodConvo(), participants: ["alice", "alice"], participantEmails: { alice: "alice@smsu.edu" },
  }));
});
test("conversations: rejected with a fake email for either participant", async () => {
  const db = ctx(env, USERS.bob).firestore();
  await assertFails(addDoc(collection(db, "conversations"), { ...goodConvo(), participantEmails: { bob: "ceo@smsu.edu", alice: "alice@smsu.edu" } }));
  await assertFails(addDoc(collection(db, "conversations"), { ...goodConvo(), participantEmails: { bob: "bob@smsu.edu", alice: "fake@smsu.edu" } }));
});
test("conversations: rejected with extra fields", async () => {
  await assertFails(addDoc(collection(ctx(env, USERS.bob).firestore(), "conversations"), { ...goodConvo(), isAdmin: true }));
});
test("conversations: app's 'find existing chat' query still works", async () => {
  const db = ctx(env, USERS.bob).firestore();
  await assertSucceeds(getDocs(query(collection(db, "conversations"), where("itemId", "==", "item1"), where("participants", "array-contains", "bob"))));
});
test("conversations: existing chat still accepts messages and lastMessage updates", async () => {
  const db = ctx(env, USERS.bob).firestore();
  await assertSucceeds(addDoc(collection(db, "conversations/c1/messages"), { senderId: "bob", receiverId: "alice", text: "Is this yours?", createdAt: now() }));
  await assertSucceeds(updateDoc(doc(db, "conversations/c1"), { lastMessage: "Is this yours?", updatedAt: now() }));
});
test("conversations: outsiders cannot read the chat or its messages", async () => {
  const db = ctx(env, USERS.mallory).firestore();
  await assertFails(getDoc(doc(db, "conversations/c1")));
  await assertFails(getDocs(collection(db, "conversations/c1/messages")));
});

// ---------- notifications (regression) ----------
test("notifications: MESSAGE notification to the other participant still allowed", async () => {
  await assertSucceeds(addDoc(collection(ctx(env, USERS.bob).firestore(), "notifications"), {
    userId: "alice", title: "New Message", message: "m", type: "MESSAGE", read: false,
    itemId: "item1", conversationId: "c1", createdAt: now(),
  }));
});
test("notifications: MATCH from the item owner is allowed", async () => {
  await assertSucceeds(addDoc(collection(ctx(env, USERS.alice).firestore(), "notifications"), {
    userId: "bob", title: "Possible Match", message: "m", type: "MATCH", read: false,
    itemId: "item1", createdAt: now(),
  }));
});
test("notifications: MATCH from a non-owner is rejected", async () => {
  await assertFails(addDoc(collection(ctx(env, USERS.bob).firestore(), "notifications"), {
    userId: "alice", title: "Possible Match", message: "m", type: "MATCH", read: false,
    itemId: "item1", createdAt: now(),
  }));
});
test("notifications: STATUS from a non-owner is rejected", async () => {
  await assertFails(addDoc(collection(ctx(env, USERS.mallory).firestore(), "notifications"), {
    userId: "alice", title: "Item Recovered", message: "m", type: "STATUS", read: false,
    itemId: "item1", createdAt: now(),
  }));
});

// ---------- documented limitation (expected to SUCCEED today) ----------
test("KNOWN LIMITATION: rules do not require email_verified (app-side gate only)", async () => {
  await assertSucceeds(addDoc(collection(ctx(env, USERS.alice, false).firestore(), "items"), aliceItem()));
});
