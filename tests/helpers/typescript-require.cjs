// Lets tests require the app's .ts/.tsx modules with their "@/..." imports.
const Module = require("node:module");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const ts = require("typescript");

const root = resolve(__dirname, "../..");
const stubs = new Map([["server-only", {}]]);
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (stubs.has(request)) return request;
  if (request.startsWith("@/")) request = resolve(root, request.slice(2));
  return resolveFilename.call(this, request, parent, ...rest);
};
for (const [name, value] of stubs) require.cache[name] = { id: name, filename: name, loaded: true, exports: value };

for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => {
    const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    module._compile(outputText, filename);
  };
}

/** The production catalog prepared by `npm run catalog:prepare`, when present. */
function preparedCatalog() {
  const { gunzipSync } = require("node:zlib");
  try {
    const seed = JSON.parse(readFileSync(resolve(root, ".generated/catalog-bootstrap.json"), "utf8"));
    return JSON.parse(gunzipSync(Buffer.from(seed.encoded, "base64")).toString("utf8"));
  } catch {
    return null;
  }
}

module.exports = { root, preparedCatalog };
