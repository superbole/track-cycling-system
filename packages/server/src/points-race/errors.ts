export type PointsRaceErrorCode =
  | "not_found"
  | "not_points_race"
  | "race_locked"
  | "race_not_open_for_results"
  | "final_sprint_not_entered"
  | "sprint_out_of_range"
  | "entry_not_on_start_list"
  | "rider_out_of_race"
  | "lap_event_already_voided";

export class PointsRaceError extends Error {
  readonly code: PointsRaceErrorCode;
  readonly status: number;

  constructor(code: PointsRaceErrorCode, status: number, message: string) {
    super(message);
    this.name = "PointsRaceError";
    this.code = code;
    this.status = status;
  }
}
