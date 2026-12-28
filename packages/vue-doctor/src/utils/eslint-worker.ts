// Worker-thread entrypoint for pooled ESLint template linting (bundled as dist/eslint-worker.js).
import { parentPort } from "node:worker_threads";
import { lintVueBatch, type EslintWorkerRequest, type EslintWorkerResponse } from "./eslint-vue-core.js";

if (!parentPort) {
  throw new Error("eslint-worker must be run inside a worker thread");
}

const port = parentPort;

port.on("message", async (request: EslintWorkerRequest) => {
  try {
    const result = await lintVueBatch(
      request.rootDirectory,
      request.files,
      request.framework,
      request.templateRuleOverrides,
      request.optedInRules ? new Set(request.optedInRules) : undefined,
      request.ruleOptions,
    );
    const response: EslintWorkerResponse = { id: request.id, ok: true, result };
    port.postMessage(response);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const response: EslintWorkerResponse = { id: request.id, ok: false, error: message };
    port.postMessage(response);
  }
});
