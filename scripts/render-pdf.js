import { constants } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PDF_DEADLINE_MS = 25_000;
const CLEANUP_GRACE_MS = 2_000;
const EXIT_RENDER_FAILURE = 1;
const EXIT_RENDERER_UNAVAILABLE = 69;
const EXIT_PRINT_OVERFLOW = 70;
const PROCESS_STARTED_AT = Date.now();
const VIEWPORT = { width: 1280, height: 720 };

class RenderPdfError extends Error {
  constructor(message, exitCode = EXIT_RENDER_FAILURE) {
    super(message);
    this.name = "RenderPdfError";
    this.exitCode = exitCode;
  }
}

const resolveRendererRoot = (moduleUrl = import.meta.url) =>
  path.resolve(path.dirname(fileURLToPath(moduleUrl)), "..");

const RENDERER_ROOT = resolveRendererRoot(import.meta.url);

const defaultOutputPath = (jsonPath) => {
  const extension = path.extname(jsonPath);
  return extension
    ? `${jsonPath.slice(0, -extension.length)}.pdf`
    : `${jsonPath}.pdf`;
};

const PRINT_CAP_FLAGS = new Map([
  ["--print-projects", "printProjects"],
  ["--print-experiences", "printExperiences"],
]);

const isPositiveDecimalCap = (value) =>
  typeof value === "string" && /^\d+$/.test(value) && /[1-9]/.test(value);

const parseRenderPdfArgs = (argv, cwd = process.cwd()) => {
  let jsonArg;
  let outArg;
  const printCaps = {};
  const seenPrintCaps = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json" || arg === "--out" || PRINT_CAP_FLAGS.has(arg)) {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
        throw new RenderPdfError("invalid renderer arguments");
      }
      const value = argv[i + 1];
      if (arg === "--json") jsonArg = value;
      else if (arg === "--out") outArg = value;
      else {
        const key = PRINT_CAP_FLAGS.get(arg);
        if (seenPrintCaps.has(key) || !isPositiveDecimalCap(value)) {
          throw new RenderPdfError("invalid renderer arguments");
        }
        seenPrintCaps.add(key);
        printCaps[key] = value;
      }
      i += 1;
      continue;
    }
    throw new RenderPdfError("invalid renderer arguments");
  }
  if (!jsonArg) throw new RenderPdfError("invalid renderer arguments");

  const jsonPath = path.resolve(cwd, jsonArg);
  const outPath = path.resolve(
    cwd,
    outArg === undefined ? defaultOutputPath(jsonArg) : outArg,
  );
  if (jsonPath === outPath) {
    throw new RenderPdfError("input and output paths must differ");
  }
  return { jsonPath, outPath, ...printCaps };
};

const MIME_TYPES = new Map([
  [".css", "text/css; charset=utf-8"],
  [".gif", "image/gif"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "application/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".txt", "text/plain; charset=utf-8"],
  [".webmanifest", "application/manifest+json"],
  [".webp", "image/webp"],
]);

const ALLOWED_ROOT_FILES = new Set([
  "404.html",
  "favicon.ico",
  "icon.png",
  "icon.svg",
  "index.html",
  "robots.txt",
  "site.webmanifest",
]);
const ALLOWED_ROOT_DIRS = new Set(["css", "img", "js"]);

const sendError = (response, status) => {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  response.end(`${status}\n`);
};

const resolveAssetPath = (requestUrl, rootDir) => {
  let pathname;
  try {
    pathname = decodeURIComponent(
      new URL(requestUrl, "http://renderer.local").pathname,
    );
  } catch {
    return { status: 400 };
  }

  const mount = "/css-resume";
  if (!pathname.startsWith(mount)) return { status: 404 };
  let rest = pathname.slice(mount.length);
  if (rest === "" || rest === "/") rest = "/index.html";
  if (!rest.startsWith("/")) return { status: 404 };

  const normalized = path.posix.normalize(rest.slice(1));
  if (
    normalized === ".." ||
    normalized.startsWith("../") ||
    path.posix.isAbsolute(normalized)
  ) {
    return { status: 403 };
  }

  const firstSegment = normalized.split("/")[0];
  const allowed =
    ALLOWED_ROOT_DIRS.has(firstSegment) || ALLOWED_ROOT_FILES.has(normalized);
  if (!allowed) return { status: 404 };

  const filePath = path.resolve(rootDir, normalized);
  const rootWithSeparator = `${path.resolve(rootDir)}${path.sep}`;
  if (
    filePath !== path.resolve(rootDir) &&
    !filePath.startsWith(rootWithSeparator)
  ) {
    return { status: 403 };
  }
  return { filePath, status: 200 };
};

const createStaticServer = async ({ rootDir = RENDERER_ROOT } = {}) => {
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== "GET" && request.method !== "HEAD") {
        sendError(response, 405);
        return;
      }
      const resolved = resolveAssetPath(request.url || "/", rootDir);
      if (!resolved.filePath) {
        sendError(response, resolved.status);
        return;
      }
      const fileStat = await stat(resolved.filePath);
      if (!fileStat.isFile()) {
        sendError(response, 404);
        return;
      }
      const extension = path.extname(resolved.filePath).toLowerCase();
      const contentType = MIME_TYPES.get(extension);
      if (!contentType) {
        sendError(response, 404);
        return;
      }
      const body = await readFile(resolved.filePath);
      response.writeHead(200, {
        "content-length": body.byteLength,
        "content-type": contentType,
        "x-content-type-options": "nosniff",
      });
      response.end(request.method === "HEAD" ? undefined : body);
    } catch {
      if (!response.headersSent) sendError(response, 404);
      else response.destroy();
    }
  });

  await new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", onError);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address !== "object") {
    server.close();
    throw new RenderPdfError(
      "renderer static server unavailable",
      EXIT_RENDERER_UNAVAILABLE,
    );
  }

  return {
    close: async () => {
      if (!server.listening) return;
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
    origin: `http://127.0.0.1:${address.port}`,
    server,
  };
};

function installResumeJson(resumeJson) {
  window.__CONFIG__ = window.__CONFIG__ || {};
  window.__CONFIG__.RESUME_JSON = resumeJson;
}

function renderStatusProbe() {
  const banner = document.getElementById("jsonErrorBanner");
  if (window.__RESUME_RENDER_DONE__ === true) return { done: true };
  if (banner && !banner.classList.contains("hidden")) return { error: true };
  return false;
}

function collectPrintOverflowOffenders() {
  const epsilonPx = 1;
  const isPrintVisible = (element) => {
    for (
      let current = element;
      current && current.nodeType === 1;
      current = current.parentElement
    ) {
      const style = getComputedStyle(current);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.visibility === "collapse"
      ) {
        return false;
      }
    }
    return true;
  };

  const elements = [
    ...new Set(
      [document.body, ...document.querySelectorAll("*")].filter(Boolean),
    ),
  ];
  const offenders = [];
  for (const element of elements) {
    if (!isPrintVisible(element)) continue;
    const style = getComputedStyle(element);
    const descriptor = {
      className: typeof element.className === "string" ? element.className : "",
      id: element.id || "",
      tagName: element.tagName,
    };
    const isBody = element === document.body;
    if (
      (isBody || ["hidden", "clip"].includes(style.overflowX)) &&
      element.scrollWidth > element.clientWidth + epsilonPx
    ) {
      offenders.push({ ...descriptor, axis: "x" });
    }
    if (
      (isBody || ["hidden", "clip"].includes(style.overflowY)) &&
      element.scrollHeight > element.clientHeight + epsilonPx
    ) {
      offenders.push({ ...descriptor, axis: "y" });
    }
  }
  return offenders;
}

const createDeadline = ({ startedAt, now, timeoutMs }) => {
  const remaining = () => {
    const value = timeoutMs - (now() - startedAt);
    if (value <= 0) {
      throw new RenderPdfError("renderer internal deadline exceeded");
    }
    return value;
  };

  const race = async (promise) => {
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(new RenderPdfError("renderer internal deadline exceeded")),
          remaining(),
        );
      });
      return await Promise.race([Promise.resolve(promise), timeout]);
    } finally {
      clearTimeout(timer);
    }
  };

  return { race, remaining };
};

const boundedCleanup = async (cleanup) => {
  let timer;
  try {
    await Promise.race([
      Promise.resolve()
        .then(cleanup)
        .catch(() => {}),
      new Promise((resolve) => {
        timer = setTimeout(resolve, CLEANUP_GRACE_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

const createNetworkRequestHandler = (rendererOrigin) => async (route) => {
  const url = route.request().url();
  if (url.startsWith("data:")) {
    await route.continue();
    return;
  }
  try {
    if (new URL(url).origin === rendererOrigin) {
      await route.continue();
      return;
    }
  } catch {
    // Invalid or nonstandard URL: blocked below.
  }
  await route.abort();
};

const validateOutputParent = async (outPath) => {
  try {
    const parent = path.dirname(outPath);
    const parentStat = await stat(parent);
    if (!parentStat.isDirectory()) throw new Error("not a directory");
    await access(parent, constants.W_OK);
  } catch {
    throw new RenderPdfError("output parent is not writable");
  }
};

const readInputDocument = async (jsonPath) => {
  let text;
  try {
    text = await readFile(jsonPath, "utf8");
  } catch {
    throw new RenderPdfError("input JSON is unreadable");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new RenderPdfError("input JSON is unparseable");
  }
};

const defaultImportPlaywright = () => import("playwright-core");

const loadChromium = async (importPlaywright) => {
  let module;
  try {
    module = await importPlaywright();
  } catch {
    throw new RenderPdfError(
      "renderer runtime unavailable",
      EXIT_RENDERER_UNAVAILABLE,
    );
  }
  const chromium = module?.chromium ?? module?.default?.chromium;
  if (!chromium) {
    throw new RenderPdfError(
      "renderer runtime unavailable",
      EXIT_RENDERER_UNAVAILABLE,
    );
  }
  return chromium;
};

const verifyChromiumExecutable = async (chromium) => {
  let executablePath;
  try {
    executablePath = chromium.executablePath();
  } catch {
    throw new RenderPdfError(
      "renderer browser unavailable",
      EXIT_RENDERER_UNAVAILABLE,
    );
  }
  try {
    await access(executablePath, constants.X_OK);
  } catch {
    throw new RenderPdfError(
      "renderer browser unavailable",
      EXIT_RENDERER_UNAVAILABLE,
    );
  }
};

const PDF_PAGE_TREE_PATTERN = /\/Type\s*\/Pages\b/;
const PDF_PAGE_LEAF_PATTERN = /\/Type\s*\/Page(?!s)\b/;
const PDF_COUNT_PATTERN = /\/Count\s+(-?\d+)/;

const extractPdfPageCount = (bytes) => {
  const text = Buffer.from(bytes).toString("latin1");
  const objects = text.split(/endobj\b/);
  const treeCounts = [];
  let leafCount = 0;

  for (const objectText of objects) {
    if (PDF_PAGE_TREE_PATTERN.test(objectText)) {
      const countMatch = PDF_COUNT_PATTERN.exec(objectText);
      if (countMatch) treeCounts.push(Number(countMatch[1]));
    }
    if (PDF_PAGE_LEAF_PATTERN.test(objectText)) leafCount += 1;
  }

  if (treeCounts.length === 0 || leafCount === 0) return null;
  const treeCount = Math.max(...treeCounts);
  if (!Number.isInteger(treeCount) || treeCount !== leafCount) return null;
  return treeCount;
};

const verifyPdfOutput = async (outPath) => {
  let bytes;
  try {
    bytes = await readFile(outPath);
  } catch {
    throw new RenderPdfError("output PDF is invalid");
  }
  if (bytes.length < 5 || bytes.subarray(0, 5).toString() !== "%PDF-") {
    throw new RenderPdfError("output PDF is invalid");
  }
  const pageCount = extractPdfPageCount(bytes);
  if (pageCount == null) {
    throw new RenderPdfError("output PDF is invalid");
  }
  if (pageCount !== 1) {
    throw new RenderPdfError(
      "print layout overflow detected",
      EXIT_PRINT_OVERFLOW,
    );
  }
};

const runCli = async (argv, dependencies = {}) => {
  const stdout =
    dependencies.stdout ?? ((line) => process.stdout.write(`${line}\n`));
  const stderr =
    dependencies.stderr ?? ((line) => process.stderr.write(`${line}\n`));
  const now = dependencies.now ?? (() => Date.now());
  const deadline = createDeadline({
    now,
    startedAt: dependencies.startedAt ?? PROCESS_STARTED_AT,
    timeoutMs: dependencies.deadlineMs ?? PDF_DEADLINE_MS,
  });

  let browser;
  let server;
  try {
    const { jsonPath, outPath, printProjects, printExperiences } =
      parseRenderPdfArgs(argv, dependencies.cwd ?? process.cwd());
    await validateOutputParent(outPath);
    const document = await readInputDocument(jsonPath);

    try {
      server = await deadline.race(
        (dependencies.serverFactory ?? createStaticServer)({
          rootDir: RENDERER_ROOT,
        }),
      );
    } catch (error) {
      if (error instanceof RenderPdfError) throw error;
      throw new RenderPdfError(
        "renderer static server unavailable",
        EXIT_RENDERER_UNAVAILABLE,
      );
    }

    const chromium = await loadChromium(
      dependencies.importPlaywright ?? defaultImportPlaywright,
    );
    await verifyChromiumExecutable(chromium);

    try {
      browser = await deadline.race(
        chromium.launch({ timeout: deadline.remaining() }),
      );
    } catch (error) {
      if (error instanceof RenderPdfError) throw error;
      throw new RenderPdfError(
        "renderer browser unavailable",
        EXIT_RENDERER_UNAVAILABLE,
      );
    }

    const context = await deadline.race(
      browser.newContext({ serviceWorkers: "block", viewport: VIEWPORT }),
    );
    const page = await deadline.race(context.newPage());
    await deadline.race(page.emulateMedia({ media: "print" }));
    await deadline.race(
      page.route("**/*", createNetworkRequestHandler(server.origin)),
    );
    await deadline.race(page.addInitScript(installResumeJson, document));
    const rendererUrl = new URL(`${server.origin}/css-resume/`);
    if (printProjects !== undefined) {
      rendererUrl.searchParams.set("printProjects", printProjects);
    }
    if (printExperiences !== undefined) {
      rendererUrl.searchParams.set("printExperiences", printExperiences);
    }
    await deadline.race(
      page.goto(rendererUrl.toString(), {
        timeout: deadline.remaining(),
        waitUntil: "load",
      }),
    );

    const statusHandle = await deadline.race(
      page.waitForFunction(renderStatusProbe, undefined, {
        polling: 100,
        timeout: deadline.remaining(),
      }),
    );
    const status = await deadline.race(statusHandle.jsonValue());
    if (status?.error) throw new RenderPdfError("page reported a render error");
    if (!status?.done)
      throw new RenderPdfError("page did not finish rendering");

    const offenders = await deadline.race(
      page.evaluate(collectPrintOverflowOffenders),
    );
    if (Array.isArray(offenders) && offenders.length > 0) {
      throw new RenderPdfError(
        "print layout overflow detected",
        EXIT_PRINT_OVERFLOW,
      );
    }

    await deadline.race(
      page.pdf({
        path: outPath,
        preferCSSPageSize: true,
        printBackground: true,
      }),
    );
    await deadline.race(verifyPdfOutput(outPath));
    return 0;
  } catch (error) {
    const controlled = error instanceof RenderPdfError;
    const exitCode = controlled ? error.exitCode : EXIT_RENDER_FAILURE;
    stderr(`render-pdf: ${controlled ? error.message : "render failure"}`);
    return exitCode;
  } finally {
    if (browser) await boundedCleanup(() => browser.close());
    if (server) await boundedCleanup(() => server.close());
  }
};

const isMainModule = () => {
  if (!process.argv[1]) return false;
  try {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
};

if (isMainModule()) {
  const exitCode = await runCli(process.argv.slice(2));
  process.exitCode = exitCode;
  setTimeout(() => process.exit(exitCode), CLEANUP_GRACE_MS).unref();
}

export {
  collectPrintOverflowOffenders,
  createStaticServer,
  defaultOutputPath,
  extractPdfPageCount,
  EXIT_RENDER_FAILURE,
  EXIT_RENDERER_UNAVAILABLE,
  EXIT_PRINT_OVERFLOW,
  installResumeJson,
  parseRenderPdfArgs,
  PDF_DEADLINE_MS,
  RENDERER_ROOT,
  RenderPdfError,
  renderStatusProbe,
  resolveRendererRoot,
  runCli,
  VIEWPORT,
};
