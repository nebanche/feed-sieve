import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import "fake-indexeddb/auto";
import { clear, list, record, remove, stats } from "../extension/archive.js";

function post(id, overrides = {}) {
  return {
    id,
    handle: "author",
    text: `Post ${id}`,
    media: "none",
    hide: false,
    reason: "No bait detected",
    score: null,
    source: "local",
    at: 1000,
    ...overrides,
  };
}

beforeEach(clear);

test("records the newest decision for each post across connections", async () => {
  const first = post("1");
  const second = post("2", { at: 2000 });
  const update = post("1", { hide: true, reason: "Reply bait" });
  await record(first);
  await record(second);
  const reopened = await import("../extension/archive.js?second-connection");
  await reopened.record(update);

  assert.deepEqual(await list(), { items: [update, second], next: null });
  assert.deepEqual(await stats(), { total: 2, hidden: 1 });
});

test("keeps the previous decision if an update fails", async () => {
  const entry = post("1");
  await record(entry);

  await assert.rejects(record({ ...entry, text: () => "can't clone" }), { name: "DataCloneError" });

  assert.deepEqual(await list(), { items: [entry], next: null });
});

test("filters by decision and case-insensitive text or handle", async () => {
  const hidden = post("1", { text: "Try my new game", hide: true });
  const kept = post("2", { handle: "GameDeveloper" });
  await record(hidden);
  await record(kept);
  await record(post("3", { hide: true }));

  assert.deepEqual(await list({ filter: "hidden", query: " GAME " }), { items: [hidden], next: null });
  assert.deepEqual(await list({ filter: "kept", query: "@game" }), { items: [kept], next: null });
  assert.deepEqual(await list({ query: "game", limit: 2 }), { items: [kept, hidden], next: null });
});

test("paginates tied timestamps even if the cursor's post is removed", async () => {
  const oldest = post("1", { hide: true });
  const middle = post("3", { hide: true });
  const newest = post("4", { hide: true });
  await record(oldest);
  await record(post("2"));
  await record(middle);
  await record(newest);

  const firstPage = await list({ filter: "hidden", limit: 1 });
  assert.deepEqual(firstPage.items, [newest]);
  assert.equal(typeof firstPage.next, "number");

  await remove(newest.id);
  await record(post("5", { hide: true }));

  const secondPage = await list({ filter: "hidden", limit: 1, before: firstPage.next });
  assert.deepEqual(secondPage.items, [middle]);
  const lastPage = await list({ filter: "hidden", limit: 1, before: secondPage.next });
  assert.deepEqual(lastPage, { items: [oldest], next: null });
});

test("prunes the oldest entries at 5,000 posts", async () => {
  for (let index = 1; index <= 5001; index++) await record(post(String(index)));

  assert.deepEqual(await stats(), { total: 5000, hidden: 0 });
  const page = await list({ limit: 5000 });
  assert.equal(page.items.length, 5000);
  assert.equal(page.items[0].id, "5001");
  assert.equal(page.items.at(-1).id, "2");
  assert.equal(page.next, null);
});

test("removes a post by id and clears all remaining entries", async () => {
  const kept = post("2");
  await record(post("1", { hide: true }));
  await record(kept);

  await remove("1");
  await remove("1");
  assert.deepEqual(await stats(), { total: 1, hidden: 0 });
  assert.deepEqual(await list(), { items: [kept], next: null });

  await clear();
  assert.deepEqual(await stats(), { total: 0, hidden: 0 });
  assert.deepEqual(await list(), { items: [], next: null });
});
