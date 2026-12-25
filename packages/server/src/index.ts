import { buildApp, defaultWebDistPath } from "./app.js";
import { ensureDataDir, loadConfig } from "./config.js";

const config = loadConfig(process.env, { webDistPath: defaultWebDistPath() });
ensureDataDir(config.dataDir);

const app = await buildApp(
  config.webDistPath === undefined ? {} : { webDistPath: config.webDistPath },
);

try {
  await app.listen({ port: config.port, host: config.host });
  console.log(
    `Listening on http://${config.host}:${config.port} (mode=${config.mode}, dataDir=${config.dataDir})`,
  );
} catch (error) {
  console.error(error);
  process.exit(1);
}
