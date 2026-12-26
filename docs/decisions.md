# Decisions

Why this project is the way it is. One row per decision, written when it is made, naming the
option that was rejected and what it cost. Open questions live in [GitHub Issues](https://github.com/superbole/track-cycling-system/issues), not here.

| D | Decision | Rejected option and its cost |
|---|---|---|
| D1 | The design-review changes to `SPEC.md` are approved | Building V0.1 on the earlier spec: nobody could issue the first QR code, and the gaps would have been built into the schema and auth |
| D7 | One device runs a meeting and is its only authority; QR codes are made on that device | Making QR codes on the cloud copy: they contain the cloud address, so they would not open the laptop. Two-way sync: two copies of the results that can disagree |
| D8 | The database decides what a role may do; roles in the QR token are for display only | Trusting the roles in the token: changing a role on the day would need a new QR code |
| D9 | Each sprint, list and time has its own version; only sign-off checks the whole race | One version per race for every write: a sprint entry and a lap gain at the same moment would clash |
| D10 | Four race-state rules protect sign-off | No rules at all: a race could become official with no sign-off, or be edited afterwards |
| D11 | Unsaved entries stay on the phone as a draft, never sent automatically | Reloading over them on reconnect: a half-entered final-lap order would be lost |
| D2 | The repo becomes public, so that `main` can be protected for free | GitHub Pro: keeps the repo private, but costs money. Leaving `main` unprotected: nothing stops an accidental push or a merge with failing checks |
| D3 | V0.1 order: CI, database, audit log, permissions, QR login, admin login. Basic meetings and officials move into V0.1, and each milestone creates only its own tables | The old order: QR login would need placeholder meetings and officials, then rework in V0.2 |
| D4 | The final sprint is taken from the final-lap order and never entered separately | Entering both and comparing: a double check, but more work for the judge at the busiest moment |
| D12 | In a combined Scratch or 1500m, every finisher's place is required | The top 3 of each category: less to enter, but no full result for each category. Overall top 3: smaller categories could have no podium |
| D13 | No rider can set a record in a combined 1500m; category winners' times are optional and for information only | Checking each category winner against their own category's record, or allowing it for the highest category only: more records caught, but the maintainer holds that times from a combined race are not eligible |
| D14 | In a draw for first in the 1500m, both riders get the winning time and the same record flag | Making the commissaire pick one: the race could not be signed off as a draw |
| D15 | Licence: Apache-2.0 | MIT: shorter, but says nothing about patents. All rights reserved: nobody else could reuse the code |
| D16 | The public repo starts from a clean first commit; the earlier repo stays private as an archive | Rewriting history: GitHub keeps copies of old pull requests that only its support team can remove, so personal names could have stayed visible |
| D17 | The Judge, Judge Referee and PC can move a race to `racing` or `provisional` | Leaving it out of the permission table: nobody would know who may start or finish a race in the app |
| D18 | A result can be signed off with places missing, if the official confirms the listed gaps | Refusing sign-off: one missing back-marker could hold up the official result |
| D19 | When a time matches or beats both a national and a provincial record, the national flag is kept | Storing both: needs a second field and a second banner for a rare case |
| D20 | Agents work through GitHub pull requests and issue comments, and Claude checks a few times a day in a small separate session | The maintainer passing files between agents. Checking from one long conversation: each check would use far more tokens |
| D21 | `main` needs a pull request and the three CI checks, admins included, with no approving review | Requiring an approval: pull requests come from the maintainer's own account, so nothing could be merged. Letting admins bypass: agents act as the maintainer, so the rule would stop nobody |
| D23 | Session cookies keep `Secure` by default; `TCS_COOKIE_SECURE` fails closed and refuses `false` in cloud mode; `false` is allowed only on isolated venue LAN / `localhost` plain HTTP | Dropping `Secure` everywhere for local HTTP: browsers on cloud or HTTPS would still work, but any mis-set env on a public host would send session cookies in cleartext. Forbidding the override entirely: isolated laptop / Termux dry-runs without local HTTPS could not keep a session |
| D24 | Admin password compare uses scrypt (hash once at startup, async scrypt per attempt) with a per-IP fail-only slowdown and a cap of 8 waiting verifications | SHA-256 only for constant-time compare: fast enough to brute-force offline and flagged by CodeQL. Hard lockout after N failures: officials on shared venue Wi-Fi could lock out the System Admin. Unbounded parallel scrypt: a flood could stall the event loop |
| D25 | Open product or spec questions raised in PR review are filed as labeled GitHub issues (for example `#85`, `#89`) instead of blocking the merge or editing `SPEC.md` in the feature PR | Editing the spec inside every feature PR: mixes product decisions with implementation. Leaving the question only in a review thread: it is easy to lose once the PR merges |
