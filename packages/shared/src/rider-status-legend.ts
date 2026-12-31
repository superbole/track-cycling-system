import type { RiderStatusCode } from "./contracts/start-list.js";

export type RiderStatusLegendItem = {
  code: RiderStatusCode;
  label: string;
  /** Placement rule in the results (SPEC.md 4.5). */
  rule: string;
  /** Who may set it (SPEC.md 5.6). */
  setBy: string;
};

/** Legend for the seven rider status codes shown on officials' screens. */
export const RIDER_STATUS_LEGEND: readonly RiderStatusLegendItem[] = [
  {
    code: "DNS",
    label: "Did not start",
    rule: "Listed with the code and no place.",
    setBy: "Race Secretary before the start; PC",
  },
  {
    code: "DNF",
    label: "Did not finish",
    rule: "Listed after placed riders with no place.",
    setBy: "Judge Referee; PC",
  },
  {
    code: "DSQ",
    label: "Disqualified",
    rule: "Listed after placed riders with no place; riders below move up. Sprints already scored stand.",
    setBy: "Judge Referee; PC",
  },
  {
    code: "WBC",
    label: "Withdrawn by commissaires",
    rule: "Takes the last place still available on the track and counts as an official finish. The rider withdrawn first is placed lowest.",
    setBy: "Judge Referee; PC",
  },
  {
    code: "REL",
    label: "Relegated",
    rule: "Moves down to the given place in the final result only.",
    setBy: "Judge Referee; PC",
  },
  {
    code: "WD",
    label: "Withdrawn",
    rule: "Listed with the code and no place.",
    setBy: "Race Secretary before the start; PC",
  },
  {
    code: "DNQ",
    label: "Did not qualify",
    rule: "Listed with the code and no place.",
    setBy: "Race Secretary; PC",
  },
];
