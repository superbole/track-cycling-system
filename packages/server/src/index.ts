import { buildApp, defaultWebDistPath } from "./app.js";
import { ensureDataDir, loadConfig, type AppConfig } from "./config.js";

function startConfig(): AppConfig {
  try {
    const loaded = loadConfig(process.env, { webDistPath: defaultWebDistPath() });
    ensureDataDir(loaded.dataDir);
    return loaded;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

const config = startConfig();

const app = await buildApp(
  config.webDistPath === undefined ? {} : { webDistPath: config.webDistPath },
);

async function shutdown(): Promise<void> {
  await app.close();
}

process.on("SIGINT", () => {
  void shutdown().finally(() => process.exit(0));
});
process.on("SIGTERM", () => {
  void shutdown().finally(() => process.exit(0));
});

try {
  await app.listen({ port: config.port, host: config.host });
  console.log(
    `Listening on http://${config.host}:${config.port} (mode=${config.mode}, dataDir=${config.dataDir})`,
  );
} catch (error) {
  console.error(error);
  process.exit(1);
}
