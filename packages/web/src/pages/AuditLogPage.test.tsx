import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectInlineError } from "../test/expectInlineError";
import { AuditLogPage } from "./AuditLogPage";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Not in jsdom. Set for the whole file, because a page can still render after a test ends.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

describe("AuditLogPage", () => {
  it("shows access denied when the API returns 403", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        json: async () => ({
          error: { code: "forbidden", message: "System Admin access required" },
        }),
      }),
    );

    render(<AuditLogPage />);

    await waitFor(() => {
      expect(screen.getByTestId("audit-denied")).toHaveTextContent("System Admin access required");
    });
  });

  it("renders audit rows for System Admin", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          total: 1,
          entries: [
            {
              id: 1,
              at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
              meetingId: null,
              raceId: null,
              actorTokenId: null,
              actorRole: "system_admin",
              actorName: null,
              action: "backup.restore",
              entity: "database",
              entityId: "tcs.sqlite",
              before: null,
              after: { carriedRevocations: 1 },
              reason: null,
            },
          ],
        }),
      }),
    );

    render(<AuditLogPage />);

    await waitFor(() => {
      expect(screen.getByTestId("audit-table")).toBeInTheDocument();
    });
    expect(screen.getByText("backup.restore")).toBeInTheDocument();
    expect(screen.getByText("system_admin")).toBeInTheDocument();
  });

  describe("filters and pages (#72)", () => {
    const calls: URLSearchParams[] = [];
    let total = 120;
    let reply: (() => Response) | null = null;
    const entry = (id: number) => ({
      id,
      at: "2026-12-20T10:00:00.000Z",
      meetingId: null,
      raceId: null,
      actorTokenId: null,
      actorRole: "pc",
      actorName: null,
      action: "race.sign_off",
      entity: "race",
      entityId: "r1",
      before: null,
      after: null,
      reason: null,
    });

    beforeEach(() => {
      calls.length = 0;
      total = 120;
      reply = null;
      vi.stubGlobal("fetch", async (url: string) => {
        if (!url.startsWith("/api/v1/admin/audit?")) {
          return new Response("{}", { status: 500 });
        }
        const params = new URLSearchParams(url.split("?")[1]);
        calls.push(params);
        if (reply) return reply();
        const offset = Number(params.get("offset"));
        const count = Math.max(0, Math.min(50, total - offset));
        return new Response(
          JSON.stringify({
            total,
            entries: Array.from({ length: count }, (_, i) => entry(total - offset - i)),
          }),
        );
      });
    });

    const last = () => Object.fromEntries(calls.at(-1)!);
    const change = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });

    it("pages through every entry and shows the range", async () => {
      render(<AuditLogPage />);
      expect(await screen.findByText("1 to 50 of 120 entries")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Newer" })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Older" }));
      expect(await screen.findByText("51 to 100 of 120 entries")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Older" }));
      expect(await screen.findByText("101 to 120 of 120 entries")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Older" })).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Newer" }));
      expect(await screen.findByText("51 to 100 of 120 entries")).toBeInTheDocument();
    });

    it("sends the filters as UTC, goes back to the first page, and clears them", async () => {
      render(<AuditLogPage />);
      fireEvent.click(await screen.findByRole("button", { name: "Older" }));
      await screen.findByText("51 to 100 of 120 entries");
      change("Action", " race.sign_off ");
      change("Entity", "race");
      change("From (UTC)", "2026-12-20T08:00");
      change("To (UTC)", "2026-12-20T12:30");
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      await screen.findByText("1 to 50 of 120 entries");
      expect(last()).toEqual({
        limit: "50",
        offset: "0",
        action: "race.sign_off",
        entity: "race",
        from: "2026-12-20T08:00:00.000Z",
        to: "2026-12-20T12:30:59.999Z",
      });
      fireEvent.click(screen.getByRole("button", { name: "Clear" }));
      await waitFor(() => expect(last()).toEqual({ limit: "50", offset: "0" }));
      expect(screen.getByLabelText("Action")).toHaveValue("");
    });

    it("says when nothing matches, and refuses a range that runs backwards", async () => {
      render(<AuditLogPage />);
      await screen.findByTestId("audit-table");
      total = 0;
      change("Action", "nothing.like_this");
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      expect(await screen.findByText("No entries match these filters")).toBeInTheDocument();
      const before = calls.length;
      change("From (UTC)", "2026-12-21T08:00");
      change("To (UTC)", "2026-12-20T08:00");
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      expect(screen.getByTestId("audit-form-error")).toHaveTextContent("before the To time");
      expect(calls).toHaveLength(before);
    });

    it("shows a 400 from the server, keeps the filters and tries again", async () => {
      render(<AuditLogPage />);
      await screen.findByTestId("audit-table");
      reply = () =>
        new Response(
          JSON.stringify({ error: { code: "bad_request", message: "from: Must be UTC" } }),
          { status: 400 },
        );
      change("Entity", "race");
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      const error = await screen.findByTestId("audit-error");
      expect(error).toHaveTextContent("from: Must be UTC");
      const again = screen.getByRole("button", { name: "Try again" });
      expectInlineError(error, again, screen.getByRole("button", { name: "Apply" }));
      expect(screen.getByLabelText("Entity")).toHaveValue("race");
      reply = null;
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await screen.findByTestId("audit-table");
      expect(last()).toMatchObject({ entity: "race" });
    });
  });
});
