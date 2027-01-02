import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { cpus, tmpdir, totalmem } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * Load test (issue #46, SPEC.md 8.4 and 8.5): simulated phones against a real server on this
 * machine, with its own temporary data. Synthetic riders only. See docs/load-test.md.
 */
const STAGES = (process.env.LOAD_PHONES ?? "50,100").split(",").map(Number);
const SECONDS = Number(process.env.LOAD_SECONDS ?? 25);
const K6 = process.env.K6 ?? "k6";
const VISIBLE_LIMIT_MS = 2_000;
const RIDERS = 12;
const PASSWORD = "synthetic-load-password";

const root = path.resolve(import.meta.dirname, "../..");
const serverEntry = path.join(root, "packages/server/dist/index.js");

function fail(message) {
  console.error(message);
  process.exit(1);
}
if (spawnSync(K6, ["version"]).status !== 0) {
  fail("k6 was not found. Install it, or set K6 to its path (docs/load-test.md).");
}
if (!existsSync(serverEntry)) {
  fail("Run `npm run build` first.");
}

const dataDir = mkdtempSync(path.join(tmpdir(), "tcs-load-"));
const port = await new Promise((resolve) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port: free } = probe.address();
    probe.close(() => resolve(free));
  });
});
const base = `http://127.0.0.1:${port}`;
let serverLog = "";
const server = spawn(process.execPath, [serverEntry], {
  env: {
    PATH: process.env.PATH,
    TCS_MODE: "local",
    TCS_DATA_DIR: dataDir,
    TCS_ADMIN_PASSWORD: PASSWORD,
    TCS_PUBLIC_URL: base,
    HOST: "127.0.0.1",
    PORT: String(port),
  },
});
for (const stream of [server.stdout, server.stderr]) {
  stream.on("data", (chunk) => (serverLog += chunk));
}

async function call(cookie, method, url, body, headers = {}) {
  const response = await fetch(`${base}/api/v1${url}`, {
    method,
    headers: {
      cookie,
      ...(body ? { "Content-Type": "application/json", "Idempotency-Key": randomUUID() } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${url}: ${response.status} ${text.slice(0, 300)}`);
  }
  return { body: text ? JSON.parse(text) : null, response };
}

const cookieOf = (response) => response.headers.get("set-cookie").split(";")[0];
const tokenOf = (loginUrl) => new URL(loginUrl).hash.replace("#t=", "");
const signIn = async (token) => cookieOf((await call("", "POST", "/auth/qr", { token })).response);

/** A meeting with five races under way; race 1 is saved only by the timed writer below. */
async function createMeeting() {
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const admin = cookieOf((await call("", "POST", "/admin/login", { password: PASSWORD })).response);
  const as = async (...args) => (await call(admin, ...args)).body;
  const { id: meetingId } = await as("POST", "/meetings", {
    name: "Synthetic load meeting",
    startDate: day(0),
    endDate: day(1),
    venue: "Synthetic Velodrome",
    trackLengthM: 250,
    level: "national",
  });
  const issue = async (role) => {
    const official = await as("POST", `/meetings/${meetingId}/officials`, {
      personName: `Synthetic ${role}`,
      roles: [role],
    });
    const token = await as("POST", `/meetings/${meetingId}/tokens/generate`, {
      officialId: official.id,
    });
    return tokenOf(token.loginUrl);
  };
  const judgeTokens = [];
  for (let i = 0; i < 5; i += 1) judgeTokens.push(await issue("judge"));
  const liveToken = await issue("live_screen");
  const pc = await signIn(await issue("pc"));
  const asPc = async (...args) => (await call(pc, ...args)).body;

  const categories = ["elite-men", "u23-men", "junior-men", "u17-boys", "elite-women"];
  const races = [];
  for (const [index, category] of categories.entries()) {
    const numbers = new Map();
    for (let i = 0; i < RIDERS; i += 1) {
      const raceNumber = String(index * 20 + i + 1);
      const entry = await asPc("POST", `/meetings/${meetingId}/entries`, {
        raceNumber,
        firstName: `Rider${raceNumber}`,
        lastName: "Sample",
        gender: category.endsWith("women") ? "W" : "M",
        categoryId: category,
        events: ["scratch"],
      });
      numbers.set(entry.id, raceNumber);
    }
    const { id } = await asPc("POST", `/meetings/${meetingId}/races`, {
      eventNo: index + 1,
      discipline: "scratch",
      raceGroup: `Load race ${index + 1}`,
      categories: [category],
      distanceValue: 5,
      distanceUnit: "km",
    });
    races.push({ id, eventNo: index + 1, entryIds: [...numbers.keys()], numbers });
  }
  const meeting = await asPc("GET", `/meetings/${meetingId}`);
  await asPc("POST", `/meetings/${meetingId}/publish`, { version: meeting.version });
  for (const race of races) {
    const version = async () => (await asPc("GET", `/races/${race.id}`)).version;
    await asPc("PUT", `/races/${race.id}/start-list`, {
      entries: [],
      seed: true,
      version: await version(),
    });
    await asPc("POST", `/races/${race.id}/start-list/close`, { version: await version() });
    await asPc("PATCH", `/races/${race.id}/status`, {
      status: "racing",
      version: await version(),
    });
  }
  return { meetingId, races, judgeTokens, liveToken, pc };
}

const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]
    : NaN;
};

/** One phone on the live screen: an open stream, a refetch on each event, and bad Wi-Fi. */
class StreamPhone {
  seen = new Set();
  firstSeq = null;
  /** The last time the connection was lost, and when it was back. */
  droppedAt = -Infinity;
  backAt = -Infinity;
  reconnects = 0;
  resyncs = 0;
  errors = [];
  stopped = false;
  pending = false;
  refreshing = false;

  constructor(cookie, meeting, onRider) {
    this.cookie = cookie;
    this.meeting = meeting;
    this.onRider = onRider;
  }

  async snapshot() {
    const { body } = await call(this.cookie, "GET", `/live/${this.meeting.meetingId}/snapshot`);
    this.lastId = body.lastEventId;
    return Number(this.lastId.split("-").at(-1));
  }

  async start() {
    this.firstSeq = (await this.snapshot()) + 1;
    this.running = this.loop();
  }

  async loop() {
    while (!this.stopped) {
      this.controller = new AbortController();
      try {
        const response = await fetch(
          `${base}/api/v1/live/${this.meeting.meetingId}/events?after=${this.lastId}`,
          { headers: { cookie: this.cookie }, signal: this.controller.signal },
        );
        if (!response.ok) throw new Error(`stream ${response.status}`);
        this.backAt = performance.now();
        let buffer = "";
        const decoder = new TextDecoder();
        for await (const chunk of response.body) {
          buffer += decoder.decode(chunk, { stream: true });
          const blocks = buffer.split("\n\n");
          buffer = blocks.pop();
          for (const block of blocks) await this.onBlock(block);
        }
        if (!this.stopped) throw new Error("stream ended");
      } catch (error) {
        if (error.name !== "AbortError") this.errors.push(String(error.message));
      }
      if (!this.stopped) {
        await sleep(500 + Math.random() * 2_000);
        this.reconnects += 1;
      }
    }
  }

  async onBlock(block) {
    const fields = Object.fromEntries(
      block.split("\n").map((line) => [line.split(": ")[0], line.slice(line.indexOf(": ") + 2)]),
    );
    if (fields.event === "resync") {
      this.resyncs += 1;
      // As in the app: the snapshot replaces everything up to its id.
      const upTo = await this.snapshot();
      for (let seq = this.firstSeq; seq <= upTo; seq += 1) this.seen.add(seq);
      void this.refresh();
    } else if (fields.id) {
      this.lastId = fields.id;
      this.seen.add(Number(fields.id.split("-").at(-1)));
      if (JSON.parse(fields.data).eventNo === 1) void this.refresh();
    }
  }

  /** Fetch what the live screen shows, again if another event came in meanwhile. */
  async refresh() {
    this.pending = true;
    if (this.refreshing) return;
    this.refreshing = true;
    while (this.pending) {
      this.pending = false;
      try {
        const { body } = await call(
          this.cookie,
          "GET",
          `/live/${this.meeting.meetingId}/display?eventNo=1`,
        );
        this.onRider(this, body.race.overall[0]?.raceNumber);
      } catch (error) {
        this.errors.push(String(error.message));
      }
    }
    this.refreshing = false;
  }

  /** Lose the connection. `forget` resumes from an id the server no longer knows. */
  drop(forget) {
    if (forget) this.lastId = "gone-1";
    this.droppedAt = performance.now();
    this.backAt = Infinity;
    this.controller.abort();
  }

  async stop() {
    this.stopped = true;
    this.controller.abort();
    await this.running;
  }
}

async function runStage(meeting, phoneCount, totals) {
  const visible = [];
  const saves = [];
  const judged = meeting.races[0];
  const onRider = (phone, raceNumber) => {
    const shown = saves.findLastIndex((save) => save.first === raceNumber);
    for (let i = phone.nextSave; i <= shown; i += 1) {
      const { at } = saves[i];
      // Offline at some point between the save and now.
      const late = phone.droppedAt >= at || at < phone.backAt;
      visible.push({ ms: performance.now() - at, late });
      phone.nextSave = i + 1;
    }
  };
  const phones = [];
  for (let i = 0; i < phoneCount; i += 1) {
    const phone = new StreamPhone(await signIn(meeting.liveToken), meeting, onRider);
    Object.assign(phone, { nextSave: 0 });
    phones.push(phone);
  }
  await Promise.all(phones.map((phone) => phone.start()));

  const setupFile = path.join(dataDir, "k6-setup.json");
  const summaryFile = path.join(dataDir, "k6-summary.json");
  writeFileSync(
    setupFile,
    JSON.stringify({
      base,
      meetingId: meeting.meetingId,
      liveToken: meeting.liveToken,
      races: meeting.races.map(({ id, eventNo, entryIds }) => ({ id, eventNo, entryIds })),
      // Races 2 and 3 have two judges each, race 4 has one, and race 5 is only read.
      judges: [1, 1, 2, 2, 3].map((race, i) => ({
        token: meeting.judgeTokens[i],
        raceId: meeting.races[race].id,
        eventNo: meeting.races[race].eventNo,
      })),
    }),
  );
  const k6 = spawn(K6, ["run", "--quiet", path.join(import.meta.dirname, "phones.k6.js")], {
    env: {
      ...process.env,
      K6_NO_USAGE_REPORT: "true",
      SETUP: setupFile,
      SUMMARY: summaryFile,
      PHONES: String(phoneCount),
      DURATION: `${SECONDS}s`,
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  let k6Exit = null;
  const k6Done = new Promise((resolve) => {
    k6.on("exit", (code) => resolve((k6Exit = code)));
  });

  // The timed writer: each save puts the next rider first, so a phone shows which save it has.
  let drops = 0;
  const cpuBefore = serverUsage().cpuSeconds;
  const started = performance.now();
  for (let n = 0; k6Exit === null; n += 1) {
    const shift = (totals.timedSaves + 1) % RIDERS;
    const order = [...judged.entryIds.slice(shift), ...judged.entryIds.slice(0, shift)];
    saves.push({ first: judged.numbers.get(order[0]), at: performance.now() });
    await call(
      meeting.pc,
      "PUT",
      `/races/${judged.id}/finish-order`,
      { entries: order.map((entryId, i) => ({ entryId, position: i + 1 })) },
      { "If-Match": String(totals.timedSaves) },
    );
    totals.timedSaves += 1;
    // Every other second a tenth of the phones lose their connection; some miss the buffer too.
    if (n % 2 === 1) {
      for (const phone of phones) {
        if (Math.random() < 0.1) {
          phone.drop(Math.random() < 0.2);
          drops += 1;
        }
      }
    }
    await Promise.race([sleep(1_000), k6Done]);
  }
  const elapsed = (performance.now() - started) / 1000;
  const usage = serverUsage();

  // Let phones that are still reconnecting catch up, then compare them with the server.
  await sleep(4_000);
  const { body: last } = await call(meeting.pc, "GET", `/live/${meeting.meetingId}/snapshot`);
  const lastSeq = Number(last.lastEventId.split("-").at(-1));
  let missed = 0;
  for (const phone of phones) {
    for (let seq = phone.firstSeq; seq <= lastSeq; seq += 1) if (!phone.seen.has(seq)) missed += 1;
  }
  const behind = phones.filter((phone) => phone.nextSave < saves.length).length;
  await Promise.all(phones.map((phone) => phone.stop()));

  const metrics = JSON.parse(readFileSync(summaryFile, "utf8"));
  const count = (name) => metrics[name]?.values.count ?? 0;
  for (const race of meeting.races) {
    race.saved = (race.saved ?? 0) + count(`saved_race_${race.eventNo}`);
  }
  const trend = (name) => {
    const { avg, med, max, "p(95)": p95 } = metrics[name].values;
    return [avg, med, p95, max].map((ms) => ms.toFixed(1)).join(" / ");
  };
  const steady = visible.filter((v) => !v.late).map((v) => v.ms);
  const all = visible.map((v) => v.ms);
  const result = {
    phones: phoneCount,
    k6Exit,
    requestsPerSecond: metrics.http_reqs.values.rate,
    unexpected: count("unexpected"),
    conflicts: count("conflicts"),
    saves: saves.length + meeting.races.reduce((n, r) => n + count(`saved_race_${r.eventNo}`), 0),
    visibleP95: percentile(steady, 0.95),
    missed,
    behind,
    streamErrors: phones.flatMap((phone) => phone.errors),
  };
  console.log(`
== ${phoneCount} phones, ${Math.round(elapsed)} s
requests                 ${count("http_reqs")} from k6 (${result.requestsPerSecond.toFixed(0)}/s), plus ${phoneCount} open streams that refetch
unexpected answers       ${result.unexpected}
saves / 409 conflicts    ${result.saves} / ${result.conflicts}
live update visible      p50 ${percentile(steady, 0.5).toFixed(0)} ms, p95 ${result.visibleP95.toFixed(0)} ms, max ${Math.max(...steady).toFixed(0)} ms (${steady.length} updates)
  with dropped phones    p95 ${percentile(all, 0.95).toFixed(0)} ms, max ${Math.max(...all).toFixed(0)} ms (includes the time offline)
login ms                 ${trend("login_ms")}  (avg / median / p95 / max)
read ms                  ${trend("read_ms")}
save ms                  ${trend("save_ms")}
connections dropped      ${drops}, reconnected ${phones.reduce((n, p) => n + p.reconnects, 0)}, by snapshot ${phones.reduce((n, p) => n + p.resyncs, 0)}
events missed            ${missed}, phones left on an old result ${behind}
server                   ${(((usage.cpuSeconds - cpuBefore) / elapsed) * 100).toFixed(0)}% of one core, ${usage.rssMb.toFixed(0)} MB`);
  return result;
}

/** CPU time and memory of the server process (Linux only; zeros elsewhere). */
function serverUsage() {
  try {
    const stat = readFileSync(`/proc/${server.pid}/stat`, "utf8").split(") ")[1].split(" ");
    return {
      cpuSeconds: (Number(stat[11]) + Number(stat[12])) / 100,
      rssMb: (Number(stat[21]) * 4096) / 1024 ** 2,
    };
  } catch {
    return { cpuSeconds: 0, rssMb: 0 };
  }
}

const problems = [];
try {
  for (let i = 0; ; i += 1) {
    try {
      if ((await fetch(`${base}/api/v1/health`)).ok) break;
    } catch {
      if (i > 50 || server.exitCode !== null)
        throw new Error(`The server did not start:\n${serverLog}`);
    }
    await sleep(200);
  }
  console.log(
    `Server and phones on one machine: ${cpus()[0].model}, ${cpus().length} threads, ${Math.round(totalmem() / 1024 ** 3)} GB, Node ${process.version}`,
  );
  const meeting = await createMeeting();
  const totals = { timedSaves: 0 };
  for (const phones of STAGES) {
    const result = await runStage(meeting, phones, totals);
    const expect = (ok, message) => ok || problems.push(`${phones} phones: ${message}`);
    expect(result.k6Exit === 0, `k6 stopped with code ${result.k6Exit}`);
    expect(result.unexpected === 0, `${result.unexpected} unexpected answers`);
    expect(result.conflicts > 0, "no 409 conflicts, so shared races were not tested");
    expect(
      result.visibleP95 < VISIBLE_LIMIT_MS,
      `updates visible in ${result.visibleP95} ms at p95, over ${VISIBLE_LIMIT_MS}`,
    );
    expect(result.missed === 0, `${result.missed} events missed`);
    expect(result.behind === 0, `${result.behind} phones left on an old result`);
    expect(
      result.streamErrors.length === 0,
      `stream errors: ${[...new Set(result.streamErrors)].join(", ")}`,
    );
  }
  // Each accepted save raises the version by one, so a lost or double save shows here.
  for (const race of meeting.races) {
    const { body } = await call(meeting.pc, "GET", `/races/${race.id}/finish-order`);
    const saved = race.eventNo === 1 ? totals.timedSaves : race.saved;
    if (body.finishOrderVersion !== saved) {
      problems.push(
        `race ${race.eventNo}: ${saved} saves accepted, version is ${body.finishOrderVersion}`,
      );
    }
  }
  if (/SQLITE_|database is locked/.test(serverLog))
    problems.push("SQLite errors in the server log");
} catch (error) {
  problems.push(error.stack);
} finally {
  if (server.exitCode === null) {
    const closed = new Promise((resolve) => server.on("exit", resolve));
    server.kill();
    await closed;
  }
  rmSync(dataDir, { recursive: true, force: true });
}
console.log(problems.length ? `\nFAILED\n- ${problems.join("\n- ")}` : "\nPASSED");
process.exit(problems.length ? 1 : 0);
