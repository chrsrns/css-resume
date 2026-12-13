import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  collectPrintOverflowOffenders,
  extractPdfPageCount,
} from "../scripts/render-pdf.js";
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

const runRenderer = ({ cwd, inputPath, outputPath, extraArgs = [] }) =>
  spawnSync(
    process.execPath,
    [
      resolve("scripts/render-pdf.js"),
      "--json",
      inputPath,
      "--out",
      outputPath,
      ...extraArgs,
    ],
    {
      cwd,
      encoding: "utf8",
      timeout: 45_000,
    },
  );

const buildCapSensitiveDocument = () => {
  const document = resumeDocumentFixture();
  document.resume.profile_image_url = "";
  document.work_experiences[0].description = "Built core services.";
  document.work_experience_key_points["1"] = [
    {
      id: 1,
      work_experience_id: 1,
      key_point: "Led the team",
      display_order: null,
      active: true,
    },
  ];
  document.work_experiences.push(
    {
      id: 2,
      resume_id: 0,
      job_title: "Senior Engineer",
      company_name: "Overflow Co",
      start_date: "2018-01",
      end_date: "2020-01",
      description:
        "Scoped operational detail for regulated distributed systems ".repeat(
          100,
        ),
      display_order: null,
      active: true,
    },
    {
      id: 3,
      resume_id: 0,
      job_title: "Principal Engineer",
      company_name: "Later Co",
      start_date: "2016-01",
      end_date: "2018-01",
      description: "Earlier work.",
      display_order: null,
      active: true,
    },
  );
  document.work_experience_key_points["2"] = Array.from(
    { length: 6 },
    (_, index) => ({
      id: index + 1,
      work_experience_id: 2,
      key_point:
        "Delivered measurable reliability and compliance outcomes across independent teams.",
      display_order: null,
      active: true,
    }),
  );
  return document;
};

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

  it("fails with exit 70 when print content overflows outside capped sections", async () => {
    const dir = await makeTempDir();
    const foreignCwd = await makeTempDir();
    const document = resumeDocumentFixture();
    document.resume.profile_image_url = "";
    document.resume.executive_summary = "overflowing content ".repeat(10_000);

    const inputPath = await writeEnvelope(dir, document);
    const outputPath = join(dir, "overflow.pdf");
    const result = runRenderer({
      cwd: foreignCwd,
      inputPath,
      outputPath,
      extraArgs: ["--print-experiences", "1"],
    });

    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    expect(result.status).toBe(70);
    expect(result.stderr).not.toContain("overflowing content");
  }, 60_000);

  it("turns an overflowing work-experience render into a valid single-page PDF with a cap", async () => {
    const dir = await makeTempDir();
    const foreignCwd = await makeTempDir();
    const document = buildCapSensitiveDocument();
    const inputPath = await writeEnvelope(dir, document);

    const uncappedOutputPath = join(dir, "uncapped.pdf");
    const uncapped = runRenderer({
      cwd: foreignCwd,
      inputPath,
      outputPath: uncappedOutputPath,
    });
    expect(uncapped.error).toBeUndefined();
    expect(uncapped.signal).toBeNull();
    expect(uncapped.status).toBe(70);

    const cappedOutputPath = join(dir, "capped.pdf");
    const capped = runRenderer({
      cwd: foreignCwd,
      inputPath,
      outputPath: cappedOutputPath,
      extraArgs: ["--print-experiences", "1"],
    });
    expect(capped.error).toBeUndefined();
    expect(capped.signal).toBeNull();
    expect(capped.status).toBe(0);

    const bytes = await readFile(cappedOutputPath);
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(extractPdfPageCount(bytes)).toBe(1);
    expect(capped.stderr).not.toContain("Scoped operational detail");
  }, 90_000);

  it("detects visible-overflow body metrics in real Chromium print media", async () => {
    const { chromium } = requireModule("playwright-core");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.emulateMedia({ media: "print" });
      await page.setContent(
        '<!doctype html><html><body style="margin:0;width:200px;height:200px;overflow:visible"><div style="width:500px;height:500px"></div></body></html>',
      );

      const offenders = await page.evaluate(collectPrintOverflowOffenders);
      expect(offenders).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ axis: "x", tagName: "BODY" }),
          expect.objectContaining({ axis: "y", tagName: "BODY" }),
        ]),
      );
    } finally {
      await browser.close();
    }
  }, 60_000);
});
