import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminHomePage } from "../pages/AdminHomePage";

const WIPED = {
  wiped: true,
  wipedAt: "2026-12-20T10:00:00.000Z",
  removed: ["database", "audit_log", "backups", "sessions", "signing_keys"],
  cannotReach: [
    { kind: "backup_dir", location: "/mnt/usb", message: "Backups in TCS_BACKUP_DIR (/mnt/usb)" },
    { kind: "cloud_copy", location: null, message: "Any copy on a cloud server" },
  ],
  restartRequired: true,
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const wipe = vi.fn<(body: unknown) => Promise<Response>>();
let kind: "system_admin" | "official";

beforeEach(() => {
  kind = "system_admin";
  wipe.mockReset();
  localStorage.clear();
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/admin/wipe")) {
      return wipe(JSON.parse(String(init?.body)));
    }
    if (url.endsWith("/auth/me")) {
      return json(
        kind === "system_admin"
          ? { kind, sessionId: "s1", roles: [kind], demoMode: false, demoRole: null }
          : {
              kind,
              sessionId: "s1",
              meetingId: "m1",
              officialId: "o1",
              tokenId: "t1",
              name: null,
              roles: ["pc"],
              tokenRoles: [],
            },
      );
    }
    return url.endsWith("/setup/status")
      ? json({
          empty: false,
          meetingCount: 1,
          demoMode: false,
          publicUrlConfigured: true,
          restoreInterrupted: false,
        })
      : json({ warnings: [], lastBackupAt: null, lastSecondaryCopyAt: null });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function fill(phrase: string, password: string) {
  render(<AdminHomePage />);
  fireEvent.click(await screen.findByTestId("wipe-open"));
  fireEvent.change(screen.getByLabelText("Type WIPE THIS LAPTOP"), { target: { value: phrase } });
  fireEvent.change(screen.getByLabelText("System Admin password"), { target: { value: password } });
  fireEvent.click(screen.getByTestId("wipe-confirm"));
}

describe("laptop wipe (#444, SPEC.md 5.6)", () => {
  it("sends the phrase and password, then shows what was and was not removed", async () => {
    localStorage.setItem("tcs:draft:x", "{}");
    wipe.mockResolvedValue(json(WIPED));
    await fill("WIPE THIS LAPTOP", "synthetic-password");
    const result = await screen.findByTestId("wipe-result");
    expect(wipe).toHaveBeenCalledExactlyOnceWith({
      confirm: "WIPE THIS LAPTOP",
      password: "synthetic-password",
    });
    expect(result).toHaveTextContent("The backups on this laptop");
    expect(screen.getByTestId("wipe-cannot-reach")).toHaveTextContent("/mnt/usb");
    expect(screen.getByTestId("wipe-cannot-reach")).toHaveTextContent("cloud server");
    expect(result).toHaveTextContent("If you started it by hand, start it again");
    expect(localStorage.getItem("tcs:draft:x")).toBeNull();
    // The old session is gone, so its actions are too.
    expect(screen.queryByTestId("backup-now")).toBeNull();
    expect(screen.queryByTestId("wipe-open")).toBeNull();
  });

  it.each([
    ["wipe this laptop", "synthetic-password", "in capitals"],
    ["WIPE THIS LAPTOP", "", "Enter the System Admin password"],
  ])("sends nothing for phrase %j and password %j", async (phrase, password, message) => {
    await fill(phrase, password);
    expect(await screen.findByTestId("wipe-error")).toHaveTextContent(message);
    expect(wipe).not.toHaveBeenCalled();
  });

  it("shows a wrong password, clears the field and does not claim a wipe", async () => {
    wipe.mockResolvedValue(
      json(
        {
          error: {
            code: "invalid_password",
            message: "Password is incorrect; nothing was wiped",
          },
        },
        403,
      ),
    );
    await fill("WIPE THIS LAPTOP", "wrong");
    expect(await screen.findByTestId("wipe-error")).toHaveTextContent("nothing was wiped");
    expect(screen.getByLabelText("System Admin password")).toHaveValue("");
    expect(screen.queryByTestId("wipe-result")).toBeNull();
  });

  it.each([
    ["the connection drops", () => Promise.reject(new TypeError("network"))],
    [
      "the server fails part-way",
      () => Promise.resolve(json({ error: { code: "internal_error", message: "x" } }, 500)),
    ],
  ])("does not claim that nothing was removed when %s", async (_name, reply) => {
    wipe.mockImplementation(reply);
    await fill("WIPE THIS LAPTOP", "synthetic-password");
    expect(await screen.findByTestId("wipe-error")).toHaveTextContent("may already be gone");
  });

  it("is not shown to an official", async () => {
    kind = "official";
    render(<AdminHomePage />);
    await screen.findByTestId("admin-home-denied");
    expect(screen.queryByTestId("wipe-panel")).toBeNull();
  });
});
