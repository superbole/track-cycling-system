// Loaded with `node --import` by the npm scripts, so that they also run in the Windows command
// prompt, which has no `${VAR:-default}`. The container starts node directly and uses /data.
import process from "node:process";

process.env.TCS_DATA_DIR ||= "./data";
