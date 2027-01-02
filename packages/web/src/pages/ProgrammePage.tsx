import { disciplineLabel, raceStatusLabel } from "../lib/disciplineLabel";
import {
  RACE_STATUSES,
  RACE_STATUS_API_SETTABLE,
  canPerform,
  computeLaps,
  defaultSprintIntervalLaps,
  generateRaceGroupName,
  meetingDayCount,
  meetingDayLabel,
  suggestCombinedDistance,
  type AuthMeResponse,
  type CategoryResponse,
  type MeetingResponse,
  type RaceResponse,
} from "@tcs/shared";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { FieldHelp } from "../components/FieldHelp";
import { InlineError } from "../components/InlineError";
import { RaceDayField } from "../components/RaceDayField";
import { ProgrammeBatchCreate } from "../components/ProgrammeBatchCreate";
import { describedBy, focusFirstError, nextFreeEventNo } from "../lib/formErrors";
import {
  createRace,
  fetchAuthMe,
  fetchMeeting,
  fetchMeetingCategories,
  fetchRaces,
  isApiError,
  isRaceVersionConflict,
  patchMeeting,
  publishMeeting,
  reorderRaces,
  shortenRace,
  updateRace,
  updateRaceStatus,
} from "../api";
import { DemoRoleBanner } from "../components/DemoRoleBanner";
import { WorkflowChecklist } from "../components/WorkflowChecklist";
import {
  canBuildProgramme,
  canChangeRaceStatus,
  canSelectRaceStatusTarget,
  canShortenPublishedRace,
} from "../lib/racePermissions";
import { dropIndexFromPointer, dropLineForRow, moveItem } from "../lib/programmeReorder";
import { formatLocalDateTime } from "../lib/formatTime";
import { effectiveOfficialRoles } from "../lib/entryPermissions";
import { officialRolesEyebrow } from "../lib/officialRoleLabels.js";
import { loadWorkflowExtras } from "../lib/meetingWorkflowData";
import { populateOpenStartLists, type BulkRaceOutcome } from "../lib/startListBulk";
import { canManageStartList } from "../lib/startListPermissions";
import {
  bulkPopulatePreview,
  buildWorkflowSteps,
  openStartListRaces,
  type RaceListSummary,
} from "../lib/workflowGuidance";
import {
  clearIdempotentWriteBinding,
  resolveIdempotencyKey,
  type IdempotentWriteBinding,
} from "../lib/idempotentWrite";
import { OfflineNotice } from "../components/OfflineNotice.js";
import { useLiveStatus } from "../live/liveContext.js";

export type ProgrammePageProps = {
  meetingId: string;
};

type PageState =
  | { kind: "loading" }
  | {
      kind: "ok";
      auth: AuthMeResponse;
      meeting: MeetingResponse;
      categories: CategoryResponse[];
      races: RaceResponse[];
      entryCount: number | null;
      summaries: Record<string, RaceListSummary>;
    }
  | { kind: "denied"; message: string }
  | { kind: "error"; message: string };

type BulkState =
  | { kind: "idle" }
  | { kind: "confirm" }
  | { kind: "running" }
  | { kind: "done"; outcomes: BulkRaceOutcome[] };

type EditorState = { kind: "closed" } | { kind: "create" } | { kind: "edit"; race: RaceResponse };

type RaceFieldKey = "eventNo" | "categories" | "raceGroup" | "distance" | "sprint";
type RaceFieldErrors = Partial<Record<RaceFieldKey, string>>;
type RowError = { raceId: string; message: string };

type RaceFormState = {
  eventNo: string;
  discipline: "points" | "scratch" | "1500m";
  raceGroup: string;
  /** True once the official typed their own group name (or edits a saved race). */
  raceGroupEdited: boolean;
  categoryIds: string[];
  distanceValue: string;
  distanceUnit: "m" | "km" | "laps";
  sprintIntervalLaps: string;
  day: number | null;
};

function resolveMeetingId(auth: AuthMeResponse, routeMeetingId: string): string | null {
  if (auth.kind === "official") {
    return auth.meetingId === routeMeetingId ? routeMeetingId : null;
  }
  return routeMeetingId;
}

function emptyForm(): RaceFormState {
  return {
    eventNo: "",
    discipline: "points",
    raceGroup: "",
    raceGroupEdited: false,
    categoryIds: [],
    distanceValue: "",
    distanceUnit: "km",
    sprintIntervalLaps: "",
    day: null,
  };
}

function formFromRace(race: RaceResponse): RaceFormState {
  return {
    eventNo: String(race.eventNo),
    discipline: race.discipline,
    raceGroup: race.raceGroup,
    raceGroupEdited: true,
    categoryIds: [...race.categories],
    distanceValue: String(race.distanceValue),
    distanceUnit: race.distanceUnit,
    sprintIntervalLaps: race.sprintIntervalLaps != null ? String(race.sprintIntervalLaps) : "",
    day: race.day,
  };
}

function suggestedGroupName(categories: CategoryResponse[], ids: string[]): string {
  return generateRaceGroupName(
    categories.filter((category) => ids.includes(category.id)).map((category) => category.name),
  );
}

function categoryLabel(categories: CategoryResponse[], id: string): string {
  return categories.find((category) => category.id === id)?.name ?? id;
}

/** Short table value: entered distance plus lap count (not repeated when entered in laps). */
function formatDistance(race: RaceResponse): string {
  if (race.distanceUnit === "laps") {
    return `${race.laps} laps`;
  }
  return `${race.distanceValue} ${race.distanceUnit} \u00b7 ${race.laps} laps`;
}

/** Full calculated detail, for the tap/keyboard detail and the ridden-distance difference note. */
function formatRiddenDetail(race: RaceResponse): string {
  return `${race.laps} laps, ${race.riddenDistanceM} m ridden`;
}

/** Ridden distance set by hand (start line moved) differs from laps x track length. */
function riddenDiffersFromCalculated(race: RaceResponse, trackLengthM: number): boolean {
  return Math.abs(race.riddenDistanceM - race.laps * trackLengthM) > 0.5;
}

export function ProgrammePage({ meetingId }: ProgrammePageProps) {
  const [page, setPage] = useState<PageState>({ kind: "loading" });
  const [editor, setEditor] = useState<EditorState>({ kind: "closed" });
  const [batchOpen, setBatchOpen] = useState(false);
  const [form, setForm] = useState<RaceFormState>(emptyForm());
  const [fieldErrors, setFieldErrors] = useState<RaceFieldErrors>({});
  const [editorError, setEditorError] = useState<string | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [reorderError, setReorderError] = useState<string | null>(null);
  const [railError, setRailError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<RowError | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelReasonInvalid, setCancelReasonInvalid] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ tick: number; scope: string } | null>(null);
  const [pending, setPending] = useState(false);
  const { writesBlocked } = useLiveStatus();
  const [distanceDetailRaceId, setDistanceDetailRaceId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [statusRaceId, setStatusRaceId] = useState<string | null>(null);
  const [shortenRaceId, setShortenRaceId] = useState<string | null>(null);
  const [shortenDistanceValue, setShortenDistanceValue] = useState("");
  const [shortenDistanceUnit, setShortenDistanceUnit] = useState<"m" | "km" | "laps">("km");
  const [shortenReason, setShortenReason] = useState("");
  const [shortenError, setShortenError] = useState<string | null>(null);
  const [justPublished, setJustPublished] = useState(false);
  const [bulk, setBulk] = useState<BulkState>({ kind: "idle" });
  const idempotencyBindingRef = useRef<IdempotentWriteBinding | null>(null);
  const [dragRaceId, setDragRaceId] = useState<string | null>(null);
  /** Where the held race would land now, for the drop line (#439). */
  const [dropTarget, setDropTarget] = useState<{ from: number; to: number } | null>(null);
  const tbodyRef = useRef<HTMLTableSectionElement | null>(null);
  const [focusHandleRaceId, setFocusHandleRaceId] = useState<string | null>(null);

  // The handle is disabled while a reorder is saving, which drops keyboard focus. Put it back
  // on the moved race's handle once the save has finished.
  useEffect(() => {
    if (!pending && focusHandleRaceId && tbodyRef.current) {
      const row = Array.from(tbodyRef.current.querySelectorAll("tr[data-race-id]")).find(
        (el) => el.getAttribute("data-race-id") === focusHandleRaceId,
      );
      row?.querySelector<HTMLButtonElement>(".programme-drag-handle")?.focus();
      setFocusHandleRaceId(null);
    }
  }, [pending, focusHandleRaceId]);

  const load = useCallback(async () => {
    setPage({ kind: "loading" });
    try {
      const auth = await fetchAuthMe();
      const scopedId = resolveMeetingId(auth, meetingId);
      if (!scopedId) {
        setPage({ kind: "denied", message: "This meeting is outside your session scope." });
        return;
      }
      const [meeting, categories, racesList] = await Promise.all([
        fetchMeeting(scopedId),
        fetchMeetingCategories(scopedId),
        fetchRaces(scopedId),
      ]);
      const extras = await loadWorkflowExtras(racesList.races, scopedId);
      setPage({
        kind: "ok",
        auth,
        meeting,
        categories: categories.categories,
        races: racesList.races,
        ...extras,
      });
    } catch (error) {
      setPage({
        kind: "error",
        message: isApiError(error) ? error.message : "Unable to load programme",
      });
    }
  }, [meetingId]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await load();
      if (cancelled) {
        return;
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [load]);

  useEffect(() => {
    if (!focusRequest) {
      return;
    }
    focusFirstError(document.querySelector(`[data-error-scope="${focusRequest.scope}"]`));
  }, [focusRequest]);

  const requestFocus = (scope: string) =>
    setFocusRequest((current) => ({ tick: (current?.tick ?? 0) + 1, scope }));

  const clearAllErrors = () => {
    setFieldErrors({});
    setEditorError(null);
    setPublishError(null);
    setRailError(null);
    setRowError(null);
    setCancelError(null);
    setCancelReasonInvalid(false);
    setShortenError(null);
  };

  const computedPreview = useMemo(() => {
    if (page.kind !== "ok") {
      return null;
    }
    const value = Number(form.distanceValue);
    if (!Number.isFinite(value) || value <= 0) {
      return null;
    }
    const laps = computeLaps(value, form.distanceUnit, page.meeting.trackLengthM);
    const ridden = laps * page.meeting.trackLengthM;
    const defaultSprint =
      form.discipline === "points" ? defaultSprintIntervalLaps(page.meeting.trackLengthM) : null;
    return { laps, ridden, defaultSprint };
  }, [form, page]);

  const distanceHint = useMemo(() => {
    if (page.kind !== "ok" || form.categoryIds.length < 2) {
      return null;
    }
    return suggestCombinedDistance(
      page.races.map((race) => ({
        categories: race.categories,
        riddenDistanceM: race.riddenDistanceM,
        distanceValue: race.distanceValue,
        distanceUnit: race.distanceUnit,
      })),
      form.categoryIds,
    );
  }, [form.categoryIds, page]);

  const applyDistanceHint = () => {
    if (!distanceHint) {
      return;
    }
    setForm((current) => ({
      ...current,
      distanceValue: String(distanceHint.distanceValue),
      distanceUnit: distanceHint.distanceUnit,
    }));
  };

  const openCreate = () => {
    setBatchOpen(false);
    idempotencyBindingRef.current = clearIdempotentWriteBinding();
    clearAllErrors();
    setForm({
      ...emptyForm(),
      eventNo: page.kind === "ok" ? String(nextFreeEventNo(page.races)) : "",
    });
    setEditor({ kind: "create" });
  };

  const openBatch = () => {
    clearAllErrors();
    setEditor({ kind: "closed" });
    setBatchOpen(true);
  };

  /** Prefilled new race: same settings, next free event number (issue #295). */
  const openDuplicate = (race: RaceResponse) => {
    idempotencyBindingRef.current = clearIdempotentWriteBinding();
    clearAllErrors();
    setBatchOpen(false);
    setForm({
      ...formFromRace(race),
      eventNo: page.kind === "ok" ? String(nextFreeEventNo(page.races)) : "",
    });
    setEditor({ kind: "create" });
  };

  const openEdit = (race: RaceResponse) => {
    idempotencyBindingRef.current = clearIdempotentWriteBinding();
    clearAllErrors();
    setForm(formFromRace(race));
    setEditor({ kind: "edit", race });
  };

  const toggleCategory = (categoryId: string) => {
    setForm((current) => {
      const set = new Set(current.categoryIds);
      if (set.has(categoryId)) {
        set.delete(categoryId);
      } else {
        set.add(categoryId);
      }
      const categoryIds = [...set];
      return {
        ...current,
        categoryIds,
        raceGroup: current.raceGroupEdited
          ? current.raceGroup
          : suggestedGroupName(page.kind === "ok" ? page.categories : [], categoryIds),
      };
    });
  };

  const saveRace = async () => {
    if (page.kind !== "ok") {
      return;
    }
    const eventNo = Number(form.eventNo);
    const distanceValue = Number(form.distanceValue);
    const editingId = editor.kind === "edit" ? editor.race.id : null;
    const errors: RaceFieldErrors = {};
    if (!Number.isInteger(eventNo) || eventNo <= 0) {
      errors.eventNo = "Event number must be a positive integer.";
    } else if (page.races.some((race) => race.eventNo === eventNo && race.id !== editingId)) {
      errors.eventNo = `Event number ${eventNo} is already used in this meeting. Choose another.`;
    }
    if (form.categoryIds.length === 0) {
      errors.categories = "Select at least one category.";
    }
    if (!form.raceGroup.trim()) {
      errors.raceGroup = "Group name is required.";
    }
    if (!Number.isFinite(distanceValue) || distanceValue <= 0) {
      errors.distance = "Distance must be a positive number.";
    }
    clearAllErrors();
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      requestFocus("editor");
      return;
    }

    const sprintIntervalLaps =
      form.discipline === "points" && form.sprintIntervalLaps.trim()
        ? Number(form.sprintIntervalLaps)
        : null;

    const payload = {
      eventNo,
      discipline: form.discipline,
      raceGroup: form.raceGroup.trim(),
      categories: form.categoryIds,
      distanceValue,
      distanceUnit: form.distanceUnit,
      sprintIntervalLaps,
      day: form.day,
    };

    const fingerprint = JSON.stringify(payload);
    const binding = resolveIdempotencyKey(idempotencyBindingRef.current, fingerprint);
    idempotencyBindingRef.current = binding;

    setPending(true);
    try {
      if (editor.kind === "create") {
        await createRace(page.meeting.id, payload, binding.key);
      } else if (editor.kind === "edit") {
        await updateRace(editor.race.id, payload, binding.key, editor.race.version);
      }
      setEditor({ kind: "closed" });
      await load();
    } catch (error) {
      if (isRaceVersionConflict(error)) {
        setEditorError("Someone else saved this race. Reload and try again.");
        await load();
      } else if (isApiError(error) && error.code === "event_no_taken") {
        setFieldErrors({ eventNo: error.message });
        idempotencyBindingRef.current = clearIdempotentWriteBinding();
      } else {
        setEditorError(isApiError(error) ? error.message : "Save failed");
        idempotencyBindingRef.current = clearIdempotentWriteBinding();
      }
      requestFocus("editor");
    } finally {
      setPending(false);
    }
  };

  const openShorten = (race: RaceResponse) => {
    idempotencyBindingRef.current = clearIdempotentWriteBinding();
    setShortenRaceId(race.id);
    setShortenDistanceValue(String(race.distanceValue));
    setShortenDistanceUnit(race.distanceUnit);
    setShortenReason("");
    clearAllErrors();
  };

  const handleShorten = async (race: RaceResponse) => {
    const distanceValue = Number(shortenDistanceValue);
    if (!shortenReason.trim()) {
      setShortenError("A reason is required to shorten a race.");
      requestFocus("shorten");
      return;
    }
    if (!Number.isFinite(distanceValue) || distanceValue <= 0) {
      setShortenError("New distance must be a positive number.");
      requestFocus("shorten");
      return;
    }
    const binding = resolveIdempotencyKey(
      idempotencyBindingRef.current,
      `shorten-${race.id}-${distanceValue}-${shortenDistanceUnit}-${shortenReason.trim()}`,
    );
    idempotencyBindingRef.current = binding;
    setPending(true);
    clearAllErrors();
    try {
      await shortenRace(
        race.id,
        {
          distanceValue,
          distanceUnit: shortenDistanceUnit,
          reason: shortenReason.trim(),
        },
        binding.key,
        race.version,
      );
      setShortenRaceId(null);
      setShortenError(null);
      await load();
    } catch (error) {
      if (isRaceVersionConflict(error)) {
        setShortenError("Someone else changed this race. Reload and try again.");
        await load();
      } else {
        setShortenError(isApiError(error) ? error.message : "Shorten failed");
        idempotencyBindingRef.current = clearIdempotentWriteBinding();
      }
      requestFocus("shorten");
    } finally {
      setPending(false);
    }
  };

  /** Move the race at `from` to `to` through one atomic server call (#297). */
  const reorderProgramme = async (from: number, to: number) => {
    // A drag can end after the connection dropped, so the disabled handle is not enough.
    if (page.kind !== "ok" || from === to || writesBlocked) {
      return;
    }
    const next = moveItem(page.races, from, to);
    if (next.every((race, index) => race.id === page.races[index]?.id)) {
      return;
    }
    const movedId = page.races[from]?.id ?? null;
    const payload = next.map((race) => ({ id: race.id, version: race.version }));
    const binding = resolveIdempotencyKey(
      idempotencyBindingRef.current,
      `reorder-${JSON.stringify(payload)}`,
    );
    idempotencyBindingRef.current = binding;
    setPending(true);
    setReorderError(null);
    setFocusHandleRaceId(movedId);
    try {
      const result = await reorderRaces(page.meeting.id, payload, binding.key);
      idempotencyBindingRef.current = clearIdempotentWriteBinding();
      setPage({ ...page, races: result.races });
    } catch (error) {
      idempotencyBindingRef.current = clearIdempotentWriteBinding();
      const conflict = isApiError(error) && error.code === "programme_conflict";
      setReorderError(
        conflict
          ? "The programme changed while you were reordering. It has been reloaded; nothing was moved."
          : isApiError(error)
            ? error.message
            : "Reorder failed",
      );
      await load();
    } finally {
      setPending(false);
    }
  };

  /** One calculation for the drop line and the drop, so they cannot disagree. */
  const dropAt = (raceId: string, clientY: number): { from: number; to: number } | null => {
    if (page.kind !== "ok") {
      return null;
    }
    const from = page.races.findIndex((race) => race.id === raceId);
    const rows = tbodyRef.current?.querySelectorAll("tr[data-race-id]");
    if (from < 0 || !rows || rows.length !== page.races.length) {
      return null;
    }
    const rects = Array.from(rows).map((row) => row.getBoundingClientRect());
    return { from, to: dropIndexFromPointer(rects, from, clientY) };
  };

  const endDrag = () => {
    setDragRaceId(null);
    setDropTarget(null);
  };

  const finishDrag = (raceId: string, clientY: number) => {
    const drop = dragRaceId === raceId ? dropAt(raceId, clientY) : null;
    endDrag();
    if (drop) {
      void reorderProgramme(drop.from, drop.to);
    }
  };

  const onHandleKeyDown = (event: KeyboardEvent, index: number) => {
    if (event.key === "ArrowUp") {
      event.preventDefault();
      void reorderProgramme(index, index - 1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      void reorderProgramme(index, index + 1);
    }
  };

  const handlePublish = async () => {
    if (page.kind !== "ok") {
      return;
    }
    const binding = resolveIdempotencyKey(
      idempotencyBindingRef.current,
      `publish-${page.meeting.version}`,
    );
    idempotencyBindingRef.current = binding;
    setPending(true);
    clearAllErrors();
    try {
      await publishMeeting(page.meeting.id, binding.key, page.meeting.version);
      setJustPublished(true);
      await load();
    } catch (error) {
      setPublishError(isApiError(error) ? error.message : "Publish failed");
      requestFocus("toolbar");
    } finally {
      setPending(false);
    }
  };

  const handleStatusChange = async (
    race: RaceResponse,
    status: (typeof RACE_STATUS_API_SETTABLE)[number],
  ) => {
    if (page.kind !== "ok") {
      return;
    }
    if (status === "cancelled") {
      clearAllErrors();
      setStatusRaceId(race.id);
      setCancelReason(race.cancelReason ?? "");
      return;
    }
    const binding = resolveIdempotencyKey(
      idempotencyBindingRef.current,
      `status-${race.id}-${status}`,
    );
    idempotencyBindingRef.current = binding;
    setPending(true);
    clearAllErrors();
    try {
      await updateRaceStatus(race.id, { status }, binding.key, race.version);
      await load();
    } catch (error) {
      setRowError({
        raceId: race.id,
        message: isApiError(error) ? error.message : "Status update failed",
      });
      requestFocus(`row-${race.id}`);
    } finally {
      setPending(false);
    }
  };

  const toggleStartListSides = async (checked: boolean) => {
    if (page.kind !== "ok" || !canToggleStartListSides) {
      return;
    }
    const binding = resolveIdempotencyKey(
      idempotencyBindingRef.current,
      `start-list-sides-${checked}-${page.meeting.version}`,
    );
    idempotencyBindingRef.current = binding;
    setPending(true);
    clearAllErrors();
    try {
      const meeting = await patchMeeting(
        page.meeting.id,
        { startListUseRailSides: checked },
        binding.key,
        page.meeting.version,
      );
      setPage({ ...page, meeting });
      idempotencyBindingRef.current = clearIdempotentWriteBinding();
    } catch (error) {
      setRailError(isApiError(error) ? error.message : "Could not update start list setting");
      idempotencyBindingRef.current = clearIdempotentWriteBinding();
      requestFocus("toolbar");
    } finally {
      setPending(false);
    }
  };

  const runBulkPopulate = async () => {
    if (page.kind !== "ok") {
      return;
    }
    setBulk({ kind: "running" });
    const targets = openStartListRaces(page.races, page.summaries).filter(
      (race) => (page.summaries[race.id]?.missing ?? 0) > 0,
    );
    const outcomes = await populateOpenStartLists(
      targets,
      effectiveOfficialRoles(page.auth),
      page.meeting.startListUseRailSides,
    );
    await load();
    setBulk({ kind: "done", outcomes });
  };

  const confirmCancel = async () => {
    if (page.kind !== "ok" || !statusRaceId) {
      return;
    }
    if (!cancelReason.trim()) {
      clearAllErrors();
      setCancelError("Cancel reason is required.");
      setCancelReasonInvalid(true);
      requestFocus("cancel");
      return;
    }
    const race = page.races.find((item) => item.id === statusRaceId);
    if (!race) {
      return;
    }
    const binding = resolveIdempotencyKey(idempotencyBindingRef.current, `cancel-${race.id}`);
    idempotencyBindingRef.current = binding;
    setPending(true);
    clearAllErrors();
    try {
      await updateRaceStatus(
        race.id,
        { status: "cancelled", cancelReason: cancelReason.trim() },
        binding.key,
        race.version,
      );
      setStatusRaceId(null);
      setCancelReason("");
      await load();
    } catch (error) {
      setCancelError(isApiError(error) ? error.message : "Cancel failed");
      requestFocus("cancel");
    } finally {
      setPending(false);
    }
  };

  if (page.kind === "loading") {
    return (
      <div className="shell">
        <p className="status__body">Loading programme…</p>
      </div>
    );
  }

  if (page.kind === "denied" || page.kind === "error") {
    return (
      <div className="shell">
        <p className="status__body status__body--error">{page.message}</p>
      </div>
    );
  }

  const dayCount = meetingDayCount(page.meeting);
  const isOutsideMeeting = (race: RaceResponse) => race.day !== null && race.day > dayCount;
  const showDay = dayCount > 1 || page.races.some(isOutsideMeeting);
  const roles = effectiveOfficialRoles(page.auth);
  const canEdit = canBuildProgramme(roles) && !page.meeting.publishedAt;
  const canPublish = canBuildProgramme(roles) && !page.meeting.publishedAt;
  const canToggleStartListSides = canManageStartList(roles);
  const startListSidesLocked = page.races.some((race) =>
    ["racing", "provisional", "official", "corrected"].includes(race.status),
  );
  const canStatus = canChangeRaceStatus(roles);
  const published = Boolean(page.meeting.publishedAt);
  const selectable = (race: RaceResponse, status: (typeof RACE_STATUSES)[number]): boolean =>
    canSelectRaceStatusTarget(roles, race.status, status, published);
  const canShorten = canShortenPublishedRace(roles) && Boolean(page.meeting.publishedAt);
  const workflowData = {
    meeting: page.meeting,
    races: page.races,
    entryCount: page.entryCount,
    summaries: page.summaries,
  };
  const preview = bulkPopulatePreview(page.races, page.summaries);
  const canBulkPopulate = canToggleStartListSides && preview.riderCount > 0;
  const startListsStep = buildWorkflowSteps(workflowData).find((step) => step.id === "prepare");
  const showStartListNextStep = Boolean(page.meeting.publishedAt) && !startListsStep?.done;

  const isRaceSetupLocked = (race: RaceResponse): boolean =>
    race.status === "cancelled" || race.status === "official" || race.status === "corrected";

  const demoBanner =
    page.auth.kind === "system_admin" && page.auth.demoMode ? (
      <DemoRoleBanner
        demoRole={page.auth.demoRole}
        onChanged={() => {
          void load();
        }}
      />
    ) : null;

  return (
    <div className="shell shell--wide shell--table" data-testid="programme-page">
      {demoBanner}
      <header className="shell__header">
        <p className="shell__eyebrow">{officialRolesEyebrow(roles)}</p>
        <h1 className="shell__title">Programme — {page.meeting.name}</h1>
        <p className="shell__nav">
          <a href={`/meetings/${page.meeting.id}/entries`}>Entries</a>
          {" · "}
          <a href="/">Home</a>
        </p>
        {page.meeting.publishedAt ? (
          <p className="status__body">
            Published {formatLocalDateTime(page.meeting.publishedAt)}. Distances are locked.
          </p>
        ) : (
          <p className="status__body">Draft programme — publish to lock distances.</p>
        )}
      </header>

      {justPublished && page.meeting.publishedAt ? (
        <p
          className="status__body workflow-notice"
          role="status"
          data-testid="publish-confirmation"
        >
          Programme published. Distances and programme setup are now locked.
        </p>
      ) : null}

      <OfflineNotice />

      <WorkflowChecklist data={workflowData} currentScreen="programme" />

      {showStartListNextStep ? (
        <section className="workflow-notice" data-testid="start-list-next-step">
          <h2 className="status__heading">Next: add riders to each start list</h2>
          <p className="status__body status__body--compact">
            Publishing did not create any start lists. Open each race&apos;s{" "}
            <strong>Start list</strong> below and tap <strong>Add riders</strong>, or add the
            eligible riders to every open start list in one go.
          </p>
        </section>
      ) : null}

      <section className="status" data-error-scope="toolbar">
        {canToggleStartListSides ? (
          <div className="programme-start-list-sides-wrap">
            <label className="programme-start-list-sides" data-testid="start-list-rail-sides">
              <input
                type="checkbox"
                checked={page.meeting.startListUseRailSides}
                disabled={pending || writesBlocked || startListSidesLocked}
                aria-invalid={railError ? true : undefined}
                aria-describedby={describedBy(railError && "rail-sides-error")}
                onChange={(event) => void toggleStartListSides(event.target.checked)}
              />
              Use rail and blue band on start lists
            </label>
            <InlineError id="rail-sides-error" message={railError} testId="rail-sides-error" />
            {startListSidesLocked ? (
              <p className="status__body status__body--compact">
                Locked after the first race has started. Turning the setting off only hides sides;
                stored rail and blue assignments stay on the server.
              </p>
            ) : page.meeting.publishedAt ? (
              <p className="status__body status__body--compact">
                You can change this after publication until a race starts.
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="entries-toolbar">
          {canEdit ? (
            <button type="button" className="button" onClick={openCreate}>
              Add race
            </button>
          ) : null}
          {canEdit ? (
            <button type="button" className="button button--secondary" onClick={openBatch}>
              Add several races
            </button>
          ) : null}
          {canEdit ? (
            <a
              className="button button--secondary"
              href={`/meetings/${page.meeting.id}/programme/import`}
            >
              Import programme
            </a>
          ) : null}
          {canPublish ? (
            <button
              type="button"
              className="button button--secondary"
              onClick={() => void handlePublish()}
              disabled={pending || writesBlocked}
            >
              Publish programme
            </button>
          ) : null}
        </div>
        <InlineError id="publish-error" message={publishError} testId="publish-error" />
        <InlineError id="reorder-error" message={reorderError} testId="reorder-error" />

        {canPublish ? (
          <div className="workflow-notice" data-testid="publish-explainer">
            <p className="status__body status__body--compact">
              <strong>What publishing does</strong>
            </p>
            <p className="status__body status__body--compact">Locks for everyone:</p>
            <ul className="workflow-notice__list">
              <li>Adding or editing races, distances and sprint intervals</li>
              <li>Meeting details</li>
            </ul>
            <p className="status__body status__body--compact">Does not lock:</p>
            <ul className="workflow-notice__list">
              <li>Entries (until a race&apos;s start list is closed)</li>
              <li>Start lists, which you can prepare before or after publishing</li>
            </ul>
            <p className="status__body status__body--compact">
              Publishing does not create start lists. Afterwards, open each race&apos;s Start list
              and add the eligible riders.
            </p>
          </div>
        ) : null}

        {canBulkPopulate && bulk.kind === "idle" ? (
          <div className="entries-toolbar">
            <button
              type="button"
              className="button button--secondary"
              data-testid="bulk-populate-open"
              disabled={pending || writesBlocked}
              onClick={() => setBulk({ kind: "confirm" })}
            >
              Add eligible riders to all open start lists
            </button>
          </div>
        ) : null}

        {bulk.kind === "confirm" ? (
          <div
            className="workflow-notice"
            role="alertdialog"
            aria-label="Confirm add riders"
            data-testid="bulk-populate-confirm"
          >
            <p className="status__body">
              Add {preview.riderCount} eligible rider{preview.riderCount === 1 ? "" : "s"} across{" "}
              {preview.raceCount} open start list{preview.raceCount === 1 ? "" : "s"}? Riders
              already listed keep their order and status. Closed lists are not changed.
            </p>
            <div className="entries-toolbar">
              <button
                type="button"
                className="button"
                data-testid="bulk-populate-confirm-button"
                disabled={writesBlocked}
                onClick={() => void runBulkPopulate()}
              >
                Add riders
              </button>
              <button
                type="button"
                className="button button--ghost"
                autoFocus
                onClick={() => setBulk({ kind: "idle" })}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {bulk.kind === "running" ? (
          <p className="status__body" role="status">
            Adding riders to start lists…
          </p>
        ) : null}

        {bulk.kind === "done" ? (
          <div className="workflow-notice" role="status" data-testid="bulk-populate-result">
            <p className="status__body">
              Added {bulk.outcomes.reduce((sum, outcome) => sum + outcome.added, 0)} rider
              {bulk.outcomes.reduce((sum, outcome) => sum + outcome.added, 0) === 1
                ? ""
                : "s"} to {bulk.outcomes.filter((outcome) => outcome.kind === "added").length} start
              list
              {bulk.outcomes.filter((outcome) => outcome.kind === "added").length === 1 ? "" : "s"}.
            </p>
            {bulk.outcomes.some(
              (outcome) => outcome.kind === "failed" || outcome.kind === "skipped",
            ) ? (
              <ul className="workflow-notice__list">
                {bulk.outcomes
                  .filter((outcome) => outcome.kind === "failed" || outcome.kind === "skipped")
                  .map((outcome) => (
                    <li key={outcome.raceId}>
                      Event {outcome.eventNo}: not changed. {outcome.message}
                    </li>
                  ))}
              </ul>
            ) : null}
            <button
              type="button"
              className="button button--ghost"
              onClick={() => setBulk({ kind: "idle" })}
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {page.races.length === 0 ? (
          <p className="status__body">No races yet. Tap Add race to start the programme.</p>
        ) : (
          <div className="entries-table-wrap programme-races">
            <table className="entries-table">
              <thead>
                <tr>
                  {canEdit ? <th className="programme-col-order">Order</th> : null}
                  <th>Event</th>
                  {showDay ? <th>Day</th> : null}
                  <th className="programme-col-start-list">Start list</th>
                  <th>Group</th>
                  <th>Discipline</th>
                  <th>Distance</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody ref={tbodyRef}>
                {page.races.map((race, index) => (
                  <tr
                    key={race.id}
                    data-race-id={race.id}
                    className={dragRaceId === race.id ? "programme-row--dragging" : undefined}
                    data-drop-line={dropLineForRow(dropTarget, index) ?? undefined}
                  >
                    {canEdit ? (
                      <td className="programme-col-order" data-label="Order">
                        <button
                          type="button"
                          className="programme-drag-handle"
                          data-testid={`drag-handle-${race.eventNo}`}
                          aria-label={`Reorder event ${race.eventNo}: drag, or use arrow up and down keys`}
                          disabled={pending || writesBlocked}
                          onPointerDown={(event) => {
                            if (event.button !== 0) {
                              return;
                            }
                            event.currentTarget.setPointerCapture(event.pointerId);
                            setDragRaceId(race.id);
                          }}
                          onPointerMove={(event) => {
                            if (dragRaceId === race.id) {
                              setDropTarget(dropAt(race.id, event.clientY));
                            }
                          }}
                          onPointerUp={(event) => finishDrag(race.id, event.clientY)}
                          onPointerCancel={endDrag}
                          onKeyDown={(event) => onHandleKeyDown(event, index)}
                        >
                          ⠿
                        </button>
                        <button
                          type="button"
                          className="button button--ghost button--small programme-move-button"
                          data-testid={`move-up-${race.eventNo}`}
                          aria-label={`Move event ${race.eventNo} up`}
                          disabled={pending || writesBlocked || index === 0}
                          onClick={() => void reorderProgramme(index, index - 1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="button button--ghost button--small programme-move-button"
                          data-testid={`move-down-${race.eventNo}`}
                          aria-label={`Move event ${race.eventNo} down`}
                          disabled={pending || writesBlocked || index === page.races.length - 1}
                          onClick={() => void reorderProgramme(index, index + 1)}
                        >
                          ↓
                        </button>
                      </td>
                    ) : null}
                    <td data-label="Event">{race.eventNo}</td>
                    {showDay ? (
                      <td data-label="Day" data-testid={`race-day-${race.eventNo}`}>
                        {race.day === null
                          ? "Not set"
                          : isOutsideMeeting(race)
                            ? `Day ${race.day} (outside the meeting dates)`
                            : meetingDayLabel(page.meeting, race.day)}
                      </td>
                    ) : null}
                    <td className="programme-col-start-list" data-label="Start list">
                      {canPerform(roles, "view_races") ? (
                        <a
                          href={`/meetings/${page.meeting.id}/races/${race.id}/start-list`}
                          className="button button--ghost button--small"
                        >
                          Start list
                          {page.summaries[race.id] ? (
                            <span className="start-list-link-count">
                              {page.summaries[race.id]!.listed} rider
                              {page.summaries[race.id]!.listed === 1 ? "" : "s"}
                              {page.summaries[race.id]!.missing > 0
                                ? `, ${page.summaries[race.id]!.missing} to add`
                                : ""}
                            </span>
                          ) : null}
                        </a>
                      ) : null}
                      {canPerform(roles, "view_races") ? (
                        <a
                          href={`/meetings/${page.meeting.id}/races/${race.id}/results`}
                          className="button button--ghost button--small"
                        >
                          Results
                        </a>
                      ) : null}
                      {(race.discipline === "scratch" || race.discipline === "1500m") &&
                      (canPerform(roles, "enter_finishing_order") ||
                        canPerform(roles, "enter_manual_1500m_times")) ? (
                        <a
                          href={`/meetings/${page.meeting.id}/races/${race.id}/finish-order`}
                          className="button button--ghost button--small"
                        >
                          Enter
                        </a>
                      ) : null}
                      {race.discipline === "points" &&
                      (canPerform(roles, "enter_sprint_places") ||
                        canPerform(roles, "record_lap_gain_loss")) ? (
                        <a
                          href={`/meetings/${page.meeting.id}/races/${race.id}/points-entry`}
                          className="button button--ghost button--small"
                        >
                          Enter points
                        </a>
                      ) : null}
                    </td>
                    <td data-label="Group">
                      {race.raceGroup}
                      <br />
                      <small>
                        {race.categories.map((id) => categoryLabel(page.categories, id)).join(", ")}
                      </small>
                    </td>
                    <td data-label="Discipline">{disciplineLabel(race.discipline)}</td>
                    <td data-label="Distance">
                      <button
                        type="button"
                        className="programme-distance-toggle"
                        aria-expanded={distanceDetailRaceId === race.id}
                        aria-controls={`distance-detail-${race.id}`}
                        aria-label={`${formatDistance(race)}. Show full laps and ridden distance`}
                        onClick={() =>
                          setDistanceDetailRaceId((current) =>
                            current === race.id ? null : race.id,
                          )
                        }
                      >
                        {formatDistance(race)}
                      </button>
                      {distanceDetailRaceId === race.id ? (
                        <>
                          <br />
                          <small
                            id={`distance-detail-${race.id}`}
                            data-testid={`distance-detail-${race.id}`}
                          >
                            {formatRiddenDetail(race)}
                          </small>
                        </>
                      ) : null}
                      {riddenDiffersFromCalculated(race, page.meeting.trackLengthM) ? (
                        <>
                          <br />
                          <small className="programme-ridden-note">
                            Ridden {race.riddenDistanceM} m (differs from {race.laps} laps)
                          </small>
                        </>
                      ) : null}
                    </td>
                    <td data-label="Status">
                      <select
                        className="input programme-status-select"
                        value={race.status}
                        disabled={
                          !canStatus ||
                          pending ||
                          writesBlocked ||
                          !RACE_STATUSES.some((status) => selectable(race, status))
                        }
                        onChange={(event) => {
                          const next = event.target.value;
                          if (
                            (RACE_STATUS_API_SETTABLE as readonly string[]).includes(next) &&
                            next !== race.status
                          ) {
                            void handleStatusChange(
                              race,
                              next as (typeof RACE_STATUS_API_SETTABLE)[number],
                            );
                          }
                        }}
                        aria-label={`Status for event ${race.eventNo}`}
                        aria-invalid={rowError?.raceId === race.id ? true : undefined}
                        aria-describedby={describedBy(
                          rowError?.raceId === race.id && `race-row-error-${race.id}`,
                        )}
                      >
                        {RACE_STATUSES.filter(
                          (status) => status === race.status || selectable(race, status),
                        ).map((status) => (
                          <option key={status} value={status}>
                            {raceStatusLabel(status)}
                          </option>
                        ))}
                      </select>
                      {race.cancelReason ? <small>{race.cancelReason}</small> : null}
                      <div data-error-scope={`row-${race.id}`}>
                        <InlineError
                          id={`race-row-error-${race.id}`}
                          message={rowError?.raceId === race.id ? rowError.message : null}
                          testId={`race-row-error-${race.eventNo}`}
                        />
                      </div>
                    </td>
                    <td className="programme-col-actions" data-label="Actions">
                      {canEdit && !isRaceSetupLocked(race) ? (
                        <button
                          type="button"
                          className="button button--ghost"
                          onClick={() => openEdit(race)}
                        >
                          Edit
                        </button>
                      ) : null}
                      {canEdit ? (
                        <button
                          type="button"
                          className="button button--ghost"
                          data-testid={`duplicate-race-${race.eventNo}`}
                          onClick={() => openDuplicate(race)}
                        >
                          Duplicate
                        </button>
                      ) : null}
                      {canShorten &&
                      !isRaceSetupLocked(race) &&
                      (race.status === "scheduled" || race.status === "start_list") ? (
                        <button
                          type="button"
                          className="button button--ghost"
                          data-testid={`shorten-race-${race.eventNo}`}
                          onClick={() => openShorten(race)}
                        >
                          Shorten
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {batchOpen && canEdit ? (
        <ProgrammeBatchCreate
          meeting={page.meeting}
          categories={page.categories}
          races={page.races}
          onClose={() => setBatchOpen(false)}
          onSaved={async () => {
            setBatchOpen(false);
            await load();
          }}
        />
      ) : null}

      {editor.kind !== "closed" ? (
        <section className="form-panel" data-testid="race-editor" data-error-scope="editor">
          <h2 className="status__heading">{editor.kind === "create" ? "Add race" : "Edit race"}</h2>
          <label className="field">
            <span>Event number</span>
            <input
              className="input"
              inputMode="numeric"
              value={form.eventNo}
              aria-invalid={fieldErrors.eventNo ? true : undefined}
              aria-describedby={describedBy(
                fieldErrors.eventNo && "race-event-no-error",
                "help-event-no",
              )}
              onChange={(event) => setForm({ ...form, eventNo: event.target.value })}
            />
          </label>
          <FieldHelp id="help-event-no" label="Event number">
            The race's number in the programme. It must be unique in this meeting and sets the
            running order shown to officials and riders.
          </FieldHelp>
          <InlineError
            id="race-event-no-error"
            message={fieldErrors.eventNo}
            testId="race-event-no-error"
          />
          <RaceDayField
            meeting={page.meeting}
            value={form.day}
            onChange={(day) => setForm({ ...form, day })}
          />
          <label className="field">
            <span>Discipline</span>
            <select
              className="input"
              value={form.discipline}
              onChange={(event) =>
                setForm({
                  ...form,
                  discipline: event.target.value as RaceFormState["discipline"],
                })
              }
            >
              <option value="points">{disciplineLabel("points")}</option>
              <option value="scratch">{disciplineLabel("scratch")}</option>
              <option value="1500m">{disciplineLabel("1500m")}</option>
            </select>
          </label>
          <label className="field">
            <span>Group name</span>
            <input
              className="input"
              value={form.raceGroup}
              aria-invalid={fieldErrors.raceGroup ? true : undefined}
              aria-describedby={describedBy(
                fieldErrors.raceGroup && "race-group-error",
                "race-group-usage",
                "help-race-group",
              )}
              onChange={(event) =>
                setForm({ ...form, raceGroup: event.target.value, raceGroupEdited: true })
              }
            />
          </label>
          <FieldHelp id="help-race-group" label="Group name">
            The display name for this race, for example "Elite &amp; U23 Men". It is built from the
            categories you select and you can edit it.
          </FieldHelp>
          <p id="race-group-usage" className="status__body status__body--compact">
            The group name is shown in the Programme table, the start-list heading and the live
            screen. It does not decide who can ride: the Categories you select (and the discipline)
            do.
            {form.raceGroupEdited && form.categoryIds.length > 0 ? (
              <>
                {" "}
                <button
                  type="button"
                  className="button button--ghost"
                  data-testid="race-group-restore"
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      raceGroup: suggestedGroupName(page.categories, current.categoryIds),
                      raceGroupEdited: false,
                    }))
                  }
                >
                  Restore generated name
                </button>
              </>
            ) : null}
          </p>
          <InlineError
            id="race-group-error"
            message={fieldErrors.raceGroup}
            testId="race-group-error"
          />
          <fieldset
            className="field"
            data-invalid-group={fieldErrors.categories ? true : undefined}
            aria-describedby={describedBy(fieldErrors.categories && "race-categories-error")}
            tabIndex={fieldErrors.categories ? -1 : undefined}
          >
            <legend>Categories</legend>
            <FieldHelp id="help-categories" label="Categories">
              Riders in the selected categories are eligible for this race. Select more than one to
              combine categories into a single race.
            </FieldHelp>
            {page.categories.map((category) => (
              <label key={category.id} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={form.categoryIds.includes(category.id)}
                  onChange={() => toggleCategory(category.id)}
                />
                {category.name}
              </label>
            ))}
            <InlineError
              id="race-categories-error"
              message={fieldErrors.categories}
              testId="race-categories-error"
            />
          </fieldset>
          {distanceHint ? (
            <p className="status__body">
              Combined hint: {distanceHint.distanceValue} {distanceHint.distanceUnit}{" "}
              <button type="button" className="button button--ghost" onClick={applyDistanceHint}>
                Use shortest
              </button>
            </p>
          ) : null}
          <div className="field-row">
            <label className="field">
              <span>Distance</span>
              <input
                className="input"
                inputMode="decimal"
                value={form.distanceValue}
                aria-invalid={fieldErrors.distance ? true : undefined}
                aria-describedby={describedBy(
                  fieldErrors.distance && "race-distance-error",
                  "help-distance",
                )}
                onChange={(event) => setForm({ ...form, distanceValue: event.target.value })}
              />
            </label>
            <label className="field">
              <span>Unit</span>
              <select
                className="input"
                value={form.distanceUnit}
                onChange={(event) =>
                  setForm({
                    ...form,
                    distanceUnit: event.target.value as RaceFormState["distanceUnit"],
                  })
                }
              >
                <option value="m">m</option>
                <option value="km">km</option>
                <option value="laps">laps</option>
              </select>
            </label>
          </div>
          <FieldHelp id="help-distance" label="Distance and unit">
            Race length in metres, kilometres or laps. Laps and ridden distance are worked out from
            the track length. For combined categories the shortest distance is usually used.
          </FieldHelp>
          <InlineError
            id="race-distance-error"
            message={fieldErrors.distance}
            testId="race-distance-error"
          />
          {computedPreview ? (
            <p className="status__body">
              Preview: {computedPreview.laps} laps, {computedPreview.ridden} m ridden
              {computedPreview.defaultSprint != null
                ? `; default sprint every ${computedPreview.defaultSprint} laps`
                : null}
            </p>
          ) : null}
          {form.discipline === "points" ? (
            <>
              <label className="field">
                <span>Sprint interval (laps, optional)</span>
                <input
                  className="input"
                  inputMode="numeric"
                  placeholder={
                    computedPreview?.defaultSprint != null
                      ? String(computedPreview.defaultSprint)
                      : ""
                  }
                  value={form.sprintIntervalLaps}
                  aria-describedby="help-sprint"
                  onChange={(event) => setForm({ ...form, sprintIntervalLaps: event.target.value })}
                />
              </label>
              <FieldHelp id="help-sprint" label="Sprint interval">
                A points sprint is scored every this many laps. Leave empty to use the default for
                the track length.
              </FieldHelp>
            </>
          ) : null}
          <InlineError id="race-editor-error" message={editorError} testId="race-editor-error" />
          <div className="entries-toolbar">
            <button
              type="button"
              className="button"
              disabled={pending || writesBlocked}
              onClick={() => void saveRace()}
            >
              Save race
            </button>
            <button
              type="button"
              className="button button--ghost"
              onClick={() => setEditor({ kind: "closed" })}
            >
              Cancel
            </button>
          </div>
        </section>
      ) : null}

      {shortenRaceId && page.kind === "ok" ? (
        <section className="form-panel" data-testid="shorten-race-panel" data-error-scope="shorten">
          <h2 className="status__heading">Shorten published race (PC)</h2>
          <p className="status__body status__body--compact">
            Before the race starts only. The reason is written to the audit log.
          </p>
          <label className="field">
            <span>New distance</span>
            <span className="field-row">
              <input
                className="input"
                inputMode="decimal"
                value={shortenDistanceValue}
                onChange={(event) => setShortenDistanceValue(event.target.value)}
              />
              <select
                className="input"
                value={shortenDistanceUnit}
                onChange={(event) =>
                  setShortenDistanceUnit(event.target.value as "m" | "km" | "laps")
                }
              >
                <option value="km">km</option>
                <option value="m">m</option>
                <option value="laps">laps</option>
              </select>
            </span>
          </label>
          <label className="field">
            <span>Reason (required)</span>
            <textarea
              className="input"
              rows={3}
              value={shortenReason}
              onChange={(event) => setShortenReason(event.target.value)}
            />
          </label>
          <InlineError id="shorten-error" message={shortenError} testId="shorten-error" />
          <div className="entries-toolbar">
            <button
              type="button"
              className="button"
              disabled={pending || writesBlocked}
              onClick={() => {
                const race = page.races.find((item) => item.id === shortenRaceId);
                if (race) {
                  void handleShorten(race);
                }
              }}
            >
              Apply shorter distance
            </button>
            <button
              type="button"
              className="button button--ghost"
              onClick={() => {
                setShortenRaceId(null);
                setShortenReason("");
                setShortenError(null);
              }}
            >
              Back
            </button>
          </div>
        </section>
      ) : null}

      {statusRaceId ? (
        <section className="form-panel" data-testid="cancel-dialog" data-error-scope="cancel">
          <h2 className="status__heading">Cancel race</h2>
          <label className="field">
            <span>Reason (required)</span>
            <textarea
              className="input"
              rows={3}
              value={cancelReason}
              aria-invalid={cancelReasonInvalid ? true : undefined}
              aria-describedby={describedBy(cancelError && "cancel-error")}
              onChange={(event) => setCancelReason(event.target.value)}
            />
          </label>
          <InlineError id="cancel-error" message={cancelError} testId="cancel-error" />
          <div className="entries-toolbar">
            <button
              type="button"
              className="button"
              disabled={pending || writesBlocked}
              onClick={() => void confirmCancel()}
            >
              Confirm cancel
            </button>
            <button
              type="button"
              className="button button--ghost"
              onClick={() => {
                setStatusRaceId(null);
                setCancelReason("");
              }}
            >
              Back
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
