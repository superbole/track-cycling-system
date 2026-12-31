import { randomUUID } from "node:crypto";
import {
  splitResultsByCategory,
  type ComputedRaceResult,
  type RaceResultRow,
  type RaceResultsResponse,
  type RiderStatusCode,
  type ScoringCategory,
  type ScoringStartListEntry,
} from "@tcs/shared";
import type { SqliteDatabase } from "../db/open.js";
import { utcNowIso } from "../db/time.js";
import { RaceWriteError } from "../races/errors.js";
import { getRaceById, toRaceResponse } from "../races/store.js";

type ResultDbRow = {
  id: string;
  raceId: string;
  entryId: string;
  raceNumber: string;
  firstName: string;
  lastName: string;
  categoryId: string;
  overallPlace: number | null;
  categoryPlace: number | null;
  subClassificationPlace: number | null;
  totalPoints: number | null;
  finishOrderFinalLap: number | null;
  winnerTimeMs: number | null;
  recordFlag: RaceResultRow["recordFlag"];
  recordSignedOff: number;
  status: RiderStatusCode | null;
  version: number;
};

type CategoryDbRow = {
  id: string;
  name: string;
  gender: "M" | "W" | "X";
  parentCategoryId: string | null;
  isSubClassification: number;
  recordCategory: string | null;
};

/**
 * Replace a race's stored results with a fresh scoring run (rows keep the
 * engine's overall order). Bumps `results_version`. Rejects (writing nothing) any
 * result whose entry is not on this race's start list.
 */
export function replaceRaceResults(
  db: SqliteDatabase,
  raceId: string,
  results: ComputedRaceResult[],
): void {
  if (!getRaceById(db, raceId)) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  const onStartList = new Set(
    (
      db
        .prepare(`SELECT entry_id AS entryId FROM StartListEntry WHERE race_id = ?`)
        .all(raceId) as {
        entryId: string;
      }[]
    ).map((row) => row.entryId),
  );
  if (results.some((r) => !onStartList.has(r.entryId))) {
    throw new RaceWriteError(
      "entry_not_on_race",
      400,
      "Result entry is not on this race's start list",
    );
  }
  const now = utcNowIso();
  const insert = db.prepare(
    `INSERT INTO RaceResult (
       id, race_id, entry_id, sort_order, overall_place, category_place,
       sub_classification_place, total_points, finish_order_final_lap, winner_time_ms,
       record_flag, record_signed_off, status, version, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  );
  db.transaction(() => {
    db.prepare(`DELETE FROM RaceResult WHERE race_id = ?`).run(raceId);
    results.forEach((r, index) => {
      insert.run(
        randomUUID(),
        raceId,
        r.entryId,
        index,
        r.overallPlace,
        r.categoryPlace,
        r.subClassificationPlace,
        r.totalPoints,
        r.finishOrderFinalLap,
        r.winnerTimeMs,
        r.recordFlag,
        r.recordSignedOff ? 1 : 0,
        r.status,
        now,
        now,
      );
    });
    db.prepare(
      `UPDATE Race SET results_version = results_version + 1, updated_at = ? WHERE id = ?`,
    ).run(now, raceId);
  })();
}

/** Stored results for a race: whole field plus the split by original category. */
export function buildRaceResultsResponse(db: SqliteDatabase, raceId: string): RaceResultsResponse {
  const race = getRaceById(db, raceId);
  if (!race) {
    throw new RaceWriteError("not_found", 404, "Race not found");
  }
  const raceCategoryIds = toRaceResponse(race).categories;
  const versionRow = db
    .prepare(`SELECT results_version AS v FROM Race WHERE id = ?`)
    .get(raceId) as { v: number } | undefined;

  const dbRows = db
    .prepare(
      `SELECT rr.id, rr.race_id AS raceId, rr.entry_id AS entryId,
              e.race_number AS raceNumber, r.first_name AS firstName, r.last_name AS lastName,
              e.category_id AS categoryId,
              rr.overall_place AS overallPlace, rr.category_place AS categoryPlace,
              rr.sub_classification_place AS subClassificationPlace,
              rr.total_points AS totalPoints, rr.finish_order_final_lap AS finishOrderFinalLap,
              rr.winner_time_ms AS winnerTimeMs, rr.record_flag AS recordFlag,
              rr.record_signed_off AS recordSignedOff, rr.status, rr.version
       FROM RaceResult rr
       JOIN Entry e ON e.id = rr.entry_id
       JOIN Rider r ON r.id = e.rider_id
       WHERE rr.race_id = ?
       ORDER BY rr.sort_order ASC`,
    )
    .all(raceId) as ResultDbRow[];

  const overall: RaceResultRow[] = dbRows.map((row) => ({
    ...row,
    recordSignedOff: row.recordSignedOff === 1,
  }));
  const rowByEntry = new Map(overall.map((row) => [row.entryId, row]));

  const categoryRows = db
    .prepare(
      `SELECT id, name, gender, parent_category_id AS parentCategoryId,
              is_sub_classification AS isSubClassification, record_category AS recordCategory
       FROM Category`,
    )
    .all() as CategoryDbRow[];
  const categoryName = new Map(categoryRows.map((c) => [c.id, c.name]));
  const categories: ScoringCategory[] = categoryRows.map((c) => ({
    id: c.id,
    parentCategoryId: c.parentCategoryId,
    isSubClassification: c.isSubClassification === 1,
    recordCategory: c.recordCategory,
    gender: c.gender,
  }));
  const startList: ScoringStartListEntry[] = overall.map((row) => ({
    entryId: row.entryId,
    categoryId: row.categoryId,
    status: row.status,
    relToPlace: null,
    wbcSequence: null,
  }));
  const computed: ComputedRaceResult[] = overall.map((row) => ({
    entryId: row.entryId,
    overallPlace: row.overallPlace,
    categoryPlace: row.categoryPlace,
    subClassificationPlace: row.subClassificationPlace,
    totalPoints: row.totalPoints,
    finishOrderFinalLap: row.finishOrderFinalLap,
    winnerTimeMs: row.winnerTimeMs,
    recordFlag: row.recordFlag,
    recordSignedOff: false,
    status: row.status,
  }));

  const pick = (entryIds: string[]): RaceResultRow[] =>
    entryIds.flatMap((id) => {
      const row = rowByEntry.get(id);
      return row ? [row] : [];
    });

  const groups = splitResultsByCategory(computed, startList, categories, raceCategoryIds).filter(
    (g) => g.entryIds.length > 0,
  );

  return {
    raceId,
    resultsVersion: versionRow?.v ?? 0,
    overall,
    categories: groups.map((g) => ({
      categoryId: g.categoryId,
      name: categoryName.get(g.categoryId) ?? g.categoryId,
      results: pick(g.entryIds),
      subClassifications: g.subClassifications.map((s) => ({
        categoryId: s.categoryId,
        name: categoryName.get(s.categoryId) ?? s.categoryId,
        results: pick(s.entryIds),
      })),
    })),
  };
}
