import test from "node:test";
import assert from "node:assert/strict";
import { judge, localJudge } from "../extension/judges.js";

const post = { id: "456", handle: "someone", text: "Testing a new idea", media: "video" };
const longPost = { ...post, text: "one two three four five\n".repeat(10).trim() };
const settings = {
  provider: "jev", prompt: "Is this engagement bait?", threshold: 0.85,
  jevKey: "jev-secret", pangram: false, pangramKey: "writing-secret",
};
const writing = { ...settings, provider: "local", pangram: true };
const answer = noul => ({ answers: { hide: { type: "noul", noul } } });

function responses(t, ...replies) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options });
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next instanceof Response ? next : Response.json(next);
  });
  return calls;
}

test("local rules target short engagement prompts and video teasers", () => {
  for (const text of ["Like & retweet!", "Comment “YES” for a copy", "Wrong answers only"]) {
    assert.equal(localJudge({ ...post, media: "none", text }).hide, true);
  }
  for (const text of ["Wait for it 👀", "Watch till the end!", "You won’t believe what happens next"]) {
    assert.equal(localJudge({ ...post, text }).hide, true);
    assert.equal(localJudge({ ...post, text, media: "image" }).hide, false);
  }
  for (const text of ["", "I like to win at chess", "Wait for it to cool before pouring.", post.text]) {
    assert.equal(localJudge({ ...post, text }).hide, false);
  }
});

test("offline, empty, short, and already-hidden posts avoid unnecessary requests", async t => {
  const calls = responses(t);
  assert.deepEqual(await judge(longPost, { ...writing, pangram: false }), localJudge(longPost));
  assert.equal((await judge({ ...post, text: " " }, settings)).hide, false);
  const short = { ...longPost, text: longPost.text.slice(4) }; // 49 words
  assert.deepEqual(await judge(short, writing), localJudge(short));
  const bait = { ...longPost, text: "Like if you agree! " + longPost.text };
  assert.equal((await judge(bait, writing)).hide, true);
  assert.equal(calls.length, 0);
});

test("Jev receives only text, media type and the filter question, and honors the threshold", async t => {
  const calls = responses(t, answer(0.85), answer(0.849));
  const result = await judge(longPost, { ...settings, pangram: true });
  assert.equal(result.source, "jev");
  assert.equal(result.hide, true);
  assert.equal(result.score, 0.85);
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.url, "https://api.typesafe.ai/v1/systemone");
  assert.equal(call.headers.Authorization, "Bearer jev-secret");
  assert.equal(call.redirect, "error");
  assert.equal(call.credentials, "omit");
  assert.deepEqual(JSON.parse(call.body), {
    model: "jev-latest", state: { text: longPost.text, media: longPost.media },
    questions: { hide: { type: "noul", instructions: settings.prompt } },
  });
  assert.equal((await judge(post, settings)).hide, false);
});

test("Pangram submits once after a Jev keep and polls until success", async t => {
  const calls = responses(t, answer(0.1), { task_id: "task-1" },
    { stage: "STAGE_PREPROCESSING" }, { stage: "STAGE_SUCCESS", fraction_ai: 0.8 });
  const result = await judge(longPost, { ...settings, pangram: true });
  assert.equal(result.source, "pangram");
  assert.equal(result.hide, true);
  assert.equal(result.score, 0.8);
  const [, submit, ...polls] = calls;
  assert.equal(submit.url, "https://text.external-api.pangram.com/task");
  assert.equal(submit.method, "POST");
  assert.deepEqual(JSON.parse(submit.body), {
    text: longPost.text, model: "pangram-4", public_dashboard_link: false,
  });
  assert.equal(polls.length, 2);
  for (const call of [submit, ...polls]) {
    assert.equal(call.headers["x-api-key"], "writing-secret");
    assert.equal(call.headers.Authorization, undefined);
    assert.equal(call.redirect, "error");
  }
  for (const poll of polls) {
    assert.equal(poll.url, submit.url + "/task-1");
    assert.equal(poll.method, "GET");
    assert.equal(poll.body, undefined);
  }
});

test("Pangram leaves AI-assisted text visible and fails open on failed tasks", async t => {
  responses(t, { task_id: "x" }, { stage: "STAGE_SUCCESS", fraction_ai: 0, fraction_ai_assisted: 1 },
    { task_id: "y" }, { stage: "STAGE_FAILED", fraction_ai: 1 });
  const kept = await judge(longPost, writing);
  assert.equal(kept.hide, false);
  assert.equal(kept.score, 0);
  const failed = await judge(longPost, writing);
  assert.equal(failed.hide, false);
  assert.ok(failed.error);
});

test("malformed scores, API failures and network errors never expose raw errors or keys", async t => {
  responses(t, answer("1"), answer(2), {}, new Response("jev-secret", { status: 401 }),
    new TypeError("Invalid header: writing-secret"));
  for (let i = 0; i < 5; ++i) {
    const verdict = await judge(post, settings);
    assert.equal(verdict.hide, false);
    assert.ok(verdict.error);
    assert.doesNotMatch(JSON.stringify(verdict), /secret/);
  }
});

test("missing keys, cancellation, and timeouts fail open before sending data", async t => {
  const calls = responses(t);
  assert.ok((await judge(post, { ...settings, jevKey: "" })).error);
  assert.ok((await judge(longPost, { ...writing, pangramKey: " " })).error);
  assert.equal((await judge(post, settings, AbortSignal.abort())).hide, false);
  t.mock.method(AbortSignal, "timeout", () => AbortSignal.abort());
  assert.match((await judge(longPost, writing)).error, /timed out/);
  assert.equal(calls.length, 0);
});

test("canceling an active Pangram check stops status polls", async t => {
  const calls = responses(t, { task_id: "pending" });
  const controller = new AbortController();
  const result = judge(longPost, writing, controller.signal);
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  const verdict = await result;
  assert.equal(verdict.hide, false);
  assert.match(verdict.error, /canceled/);
  assert.equal(calls.length, 1);
});
