import type { LiveDisplayBranding } from "@tcs/shared";
import type { CSSProperties } from "react";
import { useRotatingPage } from "../lib/livePaging";
import { sanitizeLiveTheme } from "../lib/liveTheme";

/** How long each sponsor logo stays up. */
export const SPONSOR_ROTATE_MS = 8_000;

/** Brand colours for the header band only; the results keep their standard colours. */
function bandColours(branding: LiveDisplayBranding): CSSProperties {
  const { primaryColour, primaryTextColour, accentColour } = branding;
  if (!primaryColour || !primaryTextColour) {
    return {};
  }
  return sanitizeLiveTheme({
    "--live-bg": primaryColour,
    "--live-ink": primaryTextColour,
    "--live-accent": accentColour ?? primaryTextColour,
  }) as CSSProperties;
}

/** Event name and logo in the event's colours (#273). A plain line when nothing is set. */
export function LiveBrandHeader({
  branding,
  meetingName,
}: {
  branding: LiveDisplayBranding | undefined;
  meetingName: string;
}) {
  const name = branding?.eventName ?? meetingName;
  if (!branding || (!branding.eventName && !branding.logoUrl && !branding.primaryColour)) {
    return (
      <header>
        <p className="live__meeting" data-testid="live-meeting">
          {name}
        </p>
      </header>
    );
  }
  return (
    <header className="live__brand" style={bandColours(branding)} data-testid="live-brand">
      {branding.logoUrl ? (
        <img className="live__logo" src={branding.logoUrl} alt="" data-testid="live-logo" />
      ) : null}
      <p className="live__event" data-testid="live-meeting">
        {name}
      </p>
    </header>
  );
}

/**
 * Sponsor logos taking turns (#273). Every logo stays loaded and only its visibility changes,
 * so a turn needs no network and the strip never changes height.
 */
export function LiveSponsorStrip({ sponsors }: { sponsors: LiveDisplayBranding["sponsors"] }) {
  const current = useRotatingPage(sponsors.length, true, SPONSOR_ROTATE_MS);
  if (sponsors.length === 0) {
    return null;
  }
  return (
    <footer className="live__sponsors" aria-label="Sponsors" data-testid="live-sponsors">
      {sponsors.map((sponsor, index) => (
        <img
          key={`${index}-${sponsor.imageUrl}`}
          className={index === current ? "live__sponsor live__sponsor--shown" : "live__sponsor"}
          src={sponsor.imageUrl}
          alt={sponsor.name}
        />
      ))}
    </footer>
  );
}
