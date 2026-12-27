# Test HTTPS and Wi-Fi with real phones and no internet

**Grok · high · HITL/Plan** (model tiers: [AGENTS.md](../AGENTS.md#builder-model-tiers))
**Prior decisions:** D7
**Issue:** #20 · **Spec:** SPEC.md 2.2, 2.5

## Why

Officials' phones must reach the race laptop over HTTPS at a venue with no internet. The login cookie, the service worker and in-app scanning all need HTTPS. If this fails, race day fails, so test it before building more on it.

## Needs

A laptop with Docker, a Wi-Fi router whose DNS can be set, one Android phone, one iPhone, and a domain name for option 1.

## Try

1. **Recommended:** a real domain with a publicly trusted certificate, issued at home by DNS challenge. The router's DNS points the name at the laptop. Phones need no setup.
2. **Fallback:** a local certificate authority (Caddy `tls internal` or mkcert) installed on each phone. Weaker, because a stolen laptop key could impersonate any website to those phones.

A small static page plus a cookie set with `Secure` is enough; the app is not needed.

## Record for each option, on each phone, with the internet unplugged

- Does the page load with no warning, and is the cookie kept?
- With mobile data on, does the phone leave the Wi-Fi or fail to reach the laptop? What setting fixes it?
- On iPhone, is a login in Safari visible in the installed home-screen app? (Expected: no.)
- How long the certificate lasts, against the longest gap between home setup and race day.

## Checkpoints

1. Plan approved before any domain or certificate is created.
2. The maintainer does the phone steps and reports what they see.
3. The maintainer picks the option; then update SPEC.md 2.5 and add a row to `docs/decisions.md`.
