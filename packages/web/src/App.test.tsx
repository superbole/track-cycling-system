import { APP_VERSION } from "@tcs/shared";
import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("App", () => {
  it("renders the app title and health status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          status: "ok",
          version: APP_VERSION,
          uptime: 3.2,
        }),
      }),
    );

    render(<App />);

    expect(screen.getByRole("heading", { name: "Track Cycling System" })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId("health-status")).toHaveTextContent("ok");
    });

    expect(screen.getByTestId("health-version")).toHaveTextContent(APP_VERSION);
    expect(screen.getByTestId("health-uptime")).toHaveTextContent("3.2s");
    expect(screen.getByRole("link", { name: "System Admin sign in" })).toHaveAttribute(
      "href",
      "/admin/login",
    );
    expect(screen.getByRole("link", { name: "Audit log" })).toHaveAttribute("href", "/admin/audit");
  });

  describe("session recheck on the home page", () => {
    const health = { status: "ok", version: APP_VERSION, uptime: 1 };
    const official = {
      kind: "official",
      sessionId: "s1",
      meetingId: "m1",
      officialId: "o1",
      tokenId: "t1",
      name: "Test Official",
      roles: ["judge"],
      tokenRoles: ["judge"],
    };

    function stubFetch(
      meResponses: Array<() => Promise<unknown>>,
      healthResponses: Array<() => Promise<unknown>> = [],
    ) {
      let call = 0;
      let healthCall = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
          if (url.includes("/health") && healthResponses.length > 0) {
            const nextHealth = healthResponses[Math.min(healthCall, healthResponses.length - 1)];
            healthCall += 1;
            return nextHealth!();
          }
          if (url.includes("/auth/me")) {
            const next = meResponses[Math.min(call, meResponses.length - 1)];
            call += 1;
            return next!();
          }
          return { ok: true, json: async () => health };
        }),
      );
    }

    const meOk = async () => ({ ok: true, status: 200, json: async () => official });
    const meNetworkFail = async () => {
      throw new Error("Failed to fetch");
    };
    const me401 = async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: { code: "unauthorized", message: "Not signed in" } }),
    });

    async function tick() {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });
    }

    it("keeps the session and shows a banner when a recheck fails with a network error", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        stubFetch([meOk, meNetworkFail, meOk]);
        render(<App />);

        await waitFor(() => {
          expect(screen.getByText(/Test Official/)).toBeInTheDocument();
        });
        expect(screen.queryByTestId("session-unconfirmed")).not.toBeInTheDocument();

        await tick();
        await waitFor(() => {
          expect(screen.getByTestId("session-unconfirmed")).toHaveTextContent(/not confirmed/i);
        });
        expect(screen.getByText(/Test Official/)).toBeInTheDocument();

        await tick();
        await waitFor(() => {
          expect(screen.queryByTestId("session-unconfirmed")).not.toBeInTheDocument();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the session and shows a banner on a non-401 error status", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const me500 = async () => ({
          ok: false,
          status: 500,
          json: async () => ({ error: { code: "internal", message: "Server error" } }),
        });
        stubFetch([meOk, me500, meOk]);
        render(<App />);
        await waitFor(() => {
          expect(screen.getByText(/Test Official/)).toBeInTheDocument();
        });
        await tick();
        await waitFor(() => {
          expect(screen.getByTestId("session-unconfirmed")).toBeInTheDocument();
        });
        expect(screen.getByText(/Test Official/)).toBeInTheDocument();

        await tick();
        await waitFor(() => {
          expect(screen.queryByTestId("session-unconfirmed")).not.toBeInTheDocument();
        });
        expect(screen.getByText(/Test Official/)).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the session and shows a banner when /health fails on a recheck", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const healthOk = async () => ({ ok: true, json: async () => health });
        const healthFail = async () => {
          throw new Error("Failed to fetch");
        };
        stubFetch([meOk], [healthOk, healthFail, healthOk]);
        render(<App />);
        await waitFor(() => {
          expect(screen.getByText(/Test Official/)).toBeInTheDocument();
        });
        expect(screen.queryByTestId("session-unconfirmed")).not.toBeInTheDocument();

        await tick();
        await waitFor(() => {
          expect(screen.getByTestId("session-unconfirmed")).toBeInTheDocument();
        });
        expect(screen.getByText(/Test Official/)).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("lets the newest recheck win when a slow one overlaps the next tick", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        let releaseSlow: () => void = () => {};
        const meSlowOk = () =>
          new Promise<unknown>((resolve) => {
            releaseSlow = () => resolve({ ok: true, status: 200, json: async () => official });
          });
        // Call 1: ok. Call 2 (slow, would confirm the session). Call 3 (newer): 401.
        stubFetch([meOk, meSlowOk, me401]);
        render(<App />);
        await waitFor(() => {
          expect(screen.getByText(/Test Official/)).toBeInTheDocument();
        });

        await tick(); // slow recheck starts and stays in flight
        await tick(); // newer recheck starts and gets a 401
        await waitFor(() => {
          expect(screen.queryByText(/Test Official/)).not.toBeInTheDocument();
        });

        await act(async () => {
          releaseSlow(); // stale response lands last
        });
        expect(screen.queryByText(/Test Official/)).not.toBeInTheDocument();
        expect(screen.queryByTestId("session-unconfirmed")).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    it("clears the session without a banner on 401", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        stubFetch([meOk, me401]);
        render(<App />);
        await waitFor(() => {
          expect(screen.getByText(/Test Official/)).toBeInTheDocument();
        });
        await tick();
        await waitFor(() => {
          expect(screen.queryByText(/Test Official/)).not.toBeInTheDocument();
        });
        expect(screen.queryByTestId("session-unconfirmed")).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
