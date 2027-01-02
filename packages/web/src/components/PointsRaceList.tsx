import type { RaceResponse } from "@tcs/shared";
import { useEffect, useState } from "react";
import { fetchRaces } from "../api";
import { raceStatusLabel } from "../lib/disciplineLabel";

/**
 * Race picker (SPEC.md 6.5 B): the meeting's Points races with their state,
 * each linking to its entry screen. Failure to load hides the list only.
 */
export function PointsRaceList({
  meetingId,
  currentRaceId,
}: {
  meetingId: string;
  currentRaceId: string;
}) {
  const [races, setRaces] = useState<RaceResponse[] | null>(null);

  useEffect(() => {
    let live = true;
    const run = async () => {
      try {
        const data = await fetchRaces(meetingId);
        if (live) setRaces(data.races.filter((r) => r.discipline === "points"));
      } catch {
        if (live) setRaces(null);
      }
    };
    void run();
    return () => {
      live = false;
    };
  }, [meetingId]);

  if (!races || races.length < 2) return null;
  return (
    <nav aria-labelledby="points-picker-heading" data-testid="points-race-picker">
      <h2 id="points-picker-heading">Points races</h2>
      <ul className="points-laps">
        {races.map((race) => (
          <li key={race.id}>
            {race.id === currentRaceId ? (
              <strong aria-current="page">
                Event {race.eventNo} {race.raceGroup} — {raceStatusLabel(race.status)}
              </strong>
            ) : (
              <a
                className="button button--secondary"
                href={`/meetings/${meetingId}/races/${race.id}/points-entry`}
              >
                Event {race.eventNo} {race.raceGroup} — {raceStatusLabel(race.status)}
              </a>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
