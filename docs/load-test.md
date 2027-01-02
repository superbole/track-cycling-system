# Load test

Checks that one laptop can serve 50 and then 100 phones, with live updates on screen within 2 seconds (SPEC.md 8.4, issue #46). It is not part of CI, because results on a shared CI machine would say little.

## Run it

1. Install [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/).
2. Run `npm run test:load`. It builds the app and takes about a minute and a half.

It starts its own server with its own temporary data, and removes both afterwards. It never touches `/data` or a running server. All riders are synthetic.

| Setting | Meaning | Default |
|---|---|---|
| `LOAD_PHONES` | Phones per stage | `50,100` |
| `LOAD_SECONDS` | Length of each stage | `25` |
| `K6` | Path to k6 when it is not on the `PATH` | `k6` |

For a longer run, use for example `LOAD_PHONES=100 LOAD_SECONDS=600 npm run test:load`.

## What it does

- **Phones (k6):** each signs in with a QR token, then keeps reading the programme, a race, its results and the live display.
- **Live streams (Node):** each phone also holds a live stream open and fetches the display again on every event, as the live screen does. k6 cannot hold such a stream open.
- **Judges (k6):** five judges save finishing orders. Two pairs share a race, so some saves must get a 409 and be sent again.
- **Timing:** one more official saves a new order every second. The time runs from sending that save until a phone has fetched it.
- **Bad Wi-Fi:** every two seconds about a tenth of the phones lose their connection for up to 2.5 seconds. Most catch up by replay; some must reload the snapshot.

It fails when an answer is not expected, updates take over 2 seconds at p95, a phone misses an event or stays on an old result, the log shows a SQLite error, or a race does not end on exactly the number of saves the server accepted.

## What it does not tell you

The phones run on the same machine as the server, over plain HTTP. Venue Wi-Fi, HTTPS through Caddy and real phones add time. Run it on the race laptop itself, and watch the real thing at the dry run (#49).
