import type { RaceResponse } from "@tcs/shared";

const LABELS: Record<RaceResponse["discipline"], string> = {
  points: "Points Race",
  scratch: "Scratch Race",
  "1500m": "1500m",
};

export function disciplineLabel(discipline: RaceResponse["discipline"]): string {
  return LABELS[discipline];
}
