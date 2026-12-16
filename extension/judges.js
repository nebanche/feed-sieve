const JEV = "https://api.typesafe.ai/v1/systemone";
const PANGRAM = "https://text.external-api.pangram.com/task";

const engagement = [
  /\b(?:like|rt|retweet|repost|share) if you (?:agree|remember|know|support)\b/i,
  /\b(?:like (?:and|&) (?:rt|retweet|repost)|(?:rt|retweet|repost) (?:and|&) like)\b/i,
  /\b(?:(?:rt|retweet|repost|follow) (?:this )?|like this )to (?:enter|win)\b/i,
  /\b(?:comment|reply) (?:with )?["'“‘]?(?:yes|send me|interested|amen)\b/i,
  /\b(?:wrong answers only|tag (?:a friend|\d+ friends)|follow for follow)\b/i,
];
const teasers = [
  /\b(?:watch|wait) (?:until|till?|to) the (?:very )?end\b/i,
  /\b(?:you won['’]t believe|wait (?:until|till?) you see) what happens next\b/i,
  /\bwait for it\b(?! [a-z])/i,
  /\b(?:try not to laugh|the ending got me|instant karma)\b/i,
];

export function localJudge(post) {
  const text = post.text.trim().replace(/\s+/g, " ");
  let reason = "";
  // Long posts often quote these phrases in a different context.
  if (text.length <= 280 && engagement.some(pattern => pattern.test(text))) {
    reason = "Engagement bait";
  } else if (post.media === "video" && text.length <= 140 && teasers.some(pattern => pattern.test(text))) {
    reason = "Viral video teaser";
  }
  return { hide: !!reason, reason, score: null, source: "local" };
}

async function request(url, headers, signal, payload) {
  signal.throwIfAborted();
  const response = await fetch(url, {
    method: payload ? "POST" : "GET",
    headers: payload ? { ...headers, "Content-Type": "application/json" } : headers,
    body: JSON.stringify(payload),
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw response;
  const data = await response.json();
  signal.throwIfAborted();
  return data;
}

function fraction(value) {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error("Invalid score");
  return value;
}

async function jev({ text, media }, settings, signal) {
  if (!settings.jevKey?.trim() || !settings.prompt?.trim()) throw new Error("Missing settings");
  const data = await request(JEV, { Authorization: "Bearer " + settings.jevKey.trim() }, signal, {
    model: "jev-latest",
    state: { text, media },
    questions: { hide: { type: "noul", instructions: settings.prompt } },
  });
  const score = fraction(data.answers.hide.noul);
  const hide = score >= fraction(settings.threshold);
  return { hide, reason: hide ? "Matches your filter" : "", score, source: "jev" };
}

function waitForPoll(ms, signal) {
  return new Promise(resolve => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done);
  });
}

async function pangram(text, key, signal) {
  if (!key?.trim()) throw new Error("Missing key");
  const headers = { "x-api-key": key.trim() };
  const { task_id } = await request(PANGRAM, headers, signal, {
    text, model: "pangram-4", public_dashboard_link: false,
  });
  if (typeof task_id !== "string" || !/^[\w-]+$/.test(task_id)) throw new Error("Invalid task");

  // Submit only once. All status polls share the original deadline.
  for (const delay of [200, 400, 600, 800, 1000, 1000, 1000]) {
    await waitForPoll(delay, signal);
    const result = await request(PANGRAM + "/" + task_id, headers, signal);
    if (!result.stage || result.stage === "STAGE_FAILED") break;
    if (result.stage === "STAGE_SUCCESS") {
      // Pangram 4's AI label uses generated character share, excluding AI-assisted edits.
      const score = fraction(result.fraction_ai);
      const hide = score >= 0.8;
      return { hide, reason: hide ? "Likely AI-written" : "", score, source: "pangram" };
    }
  }
  throw new Error("Incomplete task");
}

export async function judge(post, settings, signal) {
  let source = settings.provider;
  if (!post.text.trim()) return { hide: false, reason: "", score: null, source };
  const checkWriting = settings.pangram && post.text.trim().split(/\s+/, 50).length === 50;
  if (source === "local" && !checkWriting) return localJudge(post);

  const timeout = AbortSignal.timeout(checkWriting ? 6000 : 3000);
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const primary = source === "jev" ? await jev(post, settings, deadline) : localJudge(post);
    if (primary.hide || !checkWriting) return primary;
    source = "pangram";
    return await pangram(post.text, settings.pangramKey, deadline);
  } catch (cause) {
    // Response bodies and exception messages can contain private text or credentials.
    const service = source === "jev" ? "Jev" : "Pangram";
    let error = service + " unavailable";
    if (cause instanceof Response) error += " (HTTP " + cause.status + ")";
    if (deadline.aborted) error = service + (timeout.aborted ? " timed out" : " canceled");
    return { hide: false, reason: "", score: null, source, error };
  }
}
