/* global __ENV, __VU, open */
import http from "k6/http";
import { sleep } from "k6";
import { Counter, Trend } from "k6/metrics";

/**
 * The request side of the load test (issue #46): phones that sign in with a QR token and read
 * pages, and judges who save results at the same time. Started by scripts/load/load-test.mjs,
 * which also holds the live streams open, because k6 cannot.
 */
const setup = JSON.parse(open(__ENV.SETUP));
const base = setup.base;

export const options = {
  noCookiesReset: true,
  scenarios: {
    phones: {
      executor: "constant-vus",
      exec: "phone",
      vus: Number(__ENV.PHONES),
      duration: __ENV.DURATION,
      gracefulStop: "5s",
    },
    judges: {
      executor: "per-vu-iterations",
      exec: "judge",
      vus: setup.judges.length,
      iterations: 1,
      maxDuration: "10m",
    },
  },
  summaryTrendStats: ["avg", "med", "p(95)", "max"],
};

const reads = new Trend("read_ms");
const saves = new Trend("save_ms");
const logins = new Trend("login_ms");
const conflicts = new Counter("conflicts");
const unexpected = new Counter("unexpected");
// One counter per race, to compare with the version the server ends on.
const savedPerRace = Object.fromEntries(
  setup.judges.map(({ eventNo }) => [eventNo, new Counter(`saved_race_${eventNo}`)]),
);

/** Any answer that is not expected is counted and printed, so a failed run explains itself. */
function check(response, expected) {
  if (!expected.includes(response.status)) {
    unexpected.add(1);
    console.error(
      `${response.request.method} ${response.request.url}: ${response.status} ${response.error} ${String(response.body).slice(0, 200)}`,
    );
    return false;
  }
  return true;
}

function signIn(token) {
  const response = http.post(`${base}/api/v1/auth/qr`, JSON.stringify({ token }), {
    headers: { "Content-Type": "application/json" },
  });
  logins.add(response.timings.duration);
  return check(response, [200]);
}

function read(path) {
  const response = http.get(`${base}/api/v1${path}`);
  reads.add(response.timings.duration);
  check(response, [200]);
  return response;
}

let signedIn = false;

/** A spectator or official looking at the programme, a race and its results. */
export function phone() {
  if (!signedIn) {
    sleep(Math.random() * 2);
    signedIn = signIn(setup.liveToken);
    if (!signedIn) {
      sleep(1);
      return;
    }
  }
  const race = setup.races[Math.floor(Math.random() * setup.races.length)];
  read(`/live/${setup.meetingId}/snapshot`);
  read(`/meetings/${setup.meetingId}/races`);
  sleep(0.5 + Math.random());
  read(`/races/${race.id}/results`);
  read(`/live/${setup.meetingId}/display?eventNo=${race.eventNo}`);
  sleep(0.5 + Math.random() * 1.5);
}

/** Two judges share each race, so some saves must be answered 409 and sent again. */
export function judge() {
  const { token, raceId, eventNo } = setup.judges[(__VU - 1) % setup.judges.length];
  if (!signIn(token)) {
    return;
  }
  const url = `${base}/api/v1/races/${raceId}/finish-order`;
  const riders = setup.races.find((race) => race.id === raceId).entryIds;
  const until = Date.now() + parseInt(__ENV.DURATION, 10) * 1000;
  let version = JSON.parse(read(`/races/${raceId}/finish-order`).body).finishOrderVersion;
  for (let n = 1; Date.now() < until; n += 1) {
    const order = riders.slice(n % riders.length).concat(riders.slice(0, n % riders.length));
    const response = http.put(
      url,
      JSON.stringify({ entries: order.map((entryId, i) => ({ entryId, position: i + 1 })) }),
      {
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `load-${__ENV.PHONES}-${__VU}-${n}`,
          "If-Match": String(version),
        },
        responseCallback: http.expectedStatuses(200, 409),
      },
    );
    saves.add(response.timings.duration);
    if (check(response, [200, 409])) {
      const body = JSON.parse(response.body);
      if (response.status === 409) {
        conflicts.add(1);
        version = body.current.finishOrderVersion;
      } else {
        savedPerRace[eventNo].add(1);
        version = body.finishOrderVersion;
      }
    }
    sleep(0.5 + Math.random());
  }
}

export function handleSummary(data) {
  return { [__ENV.SUMMARY]: JSON.stringify(data.metrics) };
}
