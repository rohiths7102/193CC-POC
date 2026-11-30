// Lets a plain Node script import the server modules. Next aliases
// `server-only` inside its own bundles; outside a bundle the package does not
// exist, so resolve it to an empty file here. Used by `yarn test:integrity` only.
import Module from "node:module";
import { fileURLToPath } from "node:url";

const empty = fileURLToPath(new URL("./test-empty.cjs", import.meta.url));
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === "server-only") return empty;
  return resolve.call(this, request, ...rest);
};
