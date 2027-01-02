import { connect, type AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { closeApp } from "./shutdown.js";

describe("closeApp", () => {
  it("stops although a browser holds a connection it never used", async () => {
    const app = Fastify();
    await app.listen({ port: 0, host: "127.0.0.1" });
    const socket = connect((app.server.address() as AddressInfo).port, "127.0.0.1");
    socket.on("error", () => undefined);
    await new Promise((resolve) => app.server.once("connection", resolve));
    const stopped = closeApp(app, 50).then(() => "stopped");
    expect(await Promise.race([stopped, sleep(2_000, "still open")])).toBe("stopped");
    socket.destroy();
  });

  it("lets a running request finish within the grace period", async () => {
    const app = Fastify();
    let started = () => undefined as void;
    const running = new Promise<void>((resolve) => (started = resolve));
    app.get("/slow", async () => {
      started();
      await sleep(100);
      return { saved: true };
    });
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const reply = fetch(`${address}/slow`).then((response) => response.json());
    await running;
    await closeApp(app, 1_000);
    expect(await reply).toEqual({ saved: true });
  });
});
