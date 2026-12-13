import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resumeDocumentFixture } from "./fixtures/resumeDocument.js";

const requireModule = createRequire(import.meta.url);
const chromiumAvailable = (() => {
  try {
    const { chromium } = requireModule("playwright-core");
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

const smokeDescribe = chromiumAvailable ? describe : describe.skip;
const tempDirs = [];
const tinyPngDataUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const makeTempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), "render-pdf-smoke-"));
  tempDirs.push(dir);
  return dir;
};

const writeEnvelope = async (dir, document) => {
  const inputPath = join(dir, "resume.json");
  await writeFile(
    inputPath,
    JSON.stringify({
      schema_version: 2,
      generator: "render-pdf-smoke-test",
      document,
    }),
  );
  return inputPath;
};

const runRenderer = ({ cwd, inputPath, outputPath }) =>
  spawnSync(
    process.execPath,
    [
      resolve("scripts/render-pdf.js"),
      "--json",
      inputPath,
      "--out",
      outputPath,
    ],
    {
      cwd,
      encoding: "utf8",
      timeout: 45_000,
    },
  );

const listen = (server) =>
  new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen(server.address().port));
  });

const closeServer = (server) =>
  new Promise((resolveClose) => {
    server.closeAllConnections?.();
    server.close(() => resolveClose());
  });

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

smokeDescribe("render-pdf pinned Chromium smoke", () => {
  it("renders schema-v2 input to PDF, blocks remote images, and tolerates local/data images", async () => {
    const hits = [];
    const spyServer = createServer((request, response) => {
      hits.push(request.url);
      response.writeHead(200, { "content-type": "image/png" });
      response.end(Buffer.alloc(1));
    });
    const spyPort = await listen(spyServer);

    try {
      const dir = await makeTempDir();
      const foreignCwd = await makeTempDir();
      const document = resumeDocumentFixture();
      document.resume.profile_image_url = `http://127.0.0.1:${spyPort}/remote-profile.png`;
      document.portfolio_projects[0].image_url = "img/profile.jpg";
      if (document.portfolio_projects[1]) {
        document.portfolio_projects[1].image_url = tinyPngDataUrl;
      }

      const inputPath = await writeEnvelope(dir, document);
      const outputPath = join(dir, "resume.pdf");
      const result = runRenderer({ cwd: foreignCwd, inputPath, outputPath });

      expect(result.error).toBeUndefined();
      expect(result.signal).toBeNull();
      expect(result.status).toBe(0);
      expect(result.stderr).not.toContain("Seasoned developer.");
      expect((await readFile(outputPath)).subarray(0, 5).toString()).toBe(
        "%PDF-",
      );
      expect(hits).toEqual([]);
    } finally {
      await closeServer(spyServer);
    }
  }, 60_000);

  it("fails closed without exit 69 when print content overflows the fixed page", async () => {
    const dir = await makeTempDir();
    const foreignCwd = await makeTempDir();
    const document = resumeDocumentFixture();
    document.resume.profile_image_url = "";
    document.resume.executive_summary = "overflowing content ".repeat(10_000);

    const inputPath = await writeEnvelope(dir, document);
    const outputPath = join(dir, "overflow.pdf");
    const result = runRenderer({ cwd: foreignCwd, inputPath, outputPath });

    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    expect(result.status).not.toBe(0);
    expect(result.status).not.toBe(69);
    expect(result.stderr).not.toContain("overflowing content");
  }, 60_000);
});
