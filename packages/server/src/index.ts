import { buildApp, defaultWebDistPath } from "./app.js";

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? "0.0.0.0";
const webDistPath = process.env.TCS_WEB_DIST ?? defaultWebDistPath();

const app = await buildApp({ webDistPath });

try {
  await app.listen({ port, host });
  console.log(`Listening on http://${host}:${port}`);
} catch (error) {
  console.error(error);
  process.exit(1);
}
