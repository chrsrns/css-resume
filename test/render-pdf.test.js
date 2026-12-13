import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createStaticServer,
  installResumeJson,
  parseRenderPdfArgs,
  PDF_DEADLINE_MS,
  RENDERER_ROOT,
  resolveRendererRoot,
  runCli,
} from "../scripts/render-pdf.js";

const tempDirs = [];

const makeTempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), "render-pdf-test-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

const documentWithSecret = () => ({
  resume: {
    id: 0,
    name: "Jane Doe",
    executive_summary: "SECRET-DO-NOT-LEAK",
  },
  education: [],
  skills: [],
  work_experiences: [],
  portfolio_projects: [],
  languages: [],
});

const writeInputDocument = async (dir, document = documentWithSecret()) => {
  const inputPath = join(dir, "input.json");
  await writeFile(inputPath, JSON.stringify(document));
  return { inputPath, document };
};

const pdfWithPages = (pageCount = 1) => {
  const kids = Array.from(
    { length: pageCount },
    (_, index) => `${index + 2} 0 R`,
  ).join(" ");
  const leaves = Array.from(
    { length: pageCount },
    (_, index) => `${index + 2} 0 obj\n<</Type /Page /Parent 1 0 R>>\nendobj\n`,
  ).join("");
  return `%PDF-1.4\n1 0 obj\n<</Type /Pages /Count ${pageCount} /Kids [${kids}]>>\nendobj\n${leaves}%%EOF\n`;
};

const pdfWithMissingLeaves = () =>
  "%PDF-1.4\n1 0 obj\n<</Type /Pages /Count 1 /Kids [2 0 R]>>\nendobj\n%%EOF\n";

const pdfWithMismatchedCount = () =>
  "%PDF-1.4\n1 0 obj\n<</Type /Pages /Count 2 /Kids [2 0 R]>>\nendobj\n2 0 obj\n<</Type /Page /Parent 1 0 R>>\nendobj\n%%EOF\n";

const makeFakeHarness = async (dir, overrides = {}) => {
  const { inputPath, document } = await writeInputDocument(
    dir,
    overrides.document,
  );
  const outputPath = join(dir, "output.pdf");
  const routeHandlers = [];
  const page = {
    addInitScript: vi.fn(async () => {}),
    emulateMedia: vi.fn(async () => {}),
    evaluate: vi.fn(async () => []),
    goto: vi.fn(async () => {}),
    pdf: vi.fn(async ({ path }) => {
      await writeFile(path, pdfWithPages(1));
    }),
    route: vi.fn(async (_pattern, handler) => {
      routeHandlers.push(handler);
    }),
    waitForFunction: vi.fn(async () => ({
      jsonValue: async () => ({ done: true }),
    })),
    ...overrides.page,
  };
  const browser = {
    close: vi.fn(async () => {}),
    newContext: vi.fn(async () => ({
      newPage: async () => page,
    })),
    ...overrides.browser,
  };
  const chromium = {
    executablePath: () => process.execPath,
    launch: vi.fn(async () => browser),
    ...overrides.chromium,
  };
  const server = {
    close: vi.fn(async () => {}),
    origin: "http://127.0.0.1:41234",
    server: null,
  };
  const stderr = [];
  const stdout = [];
  const deps = {
    importPlaywright: async () => ({ chromium }),
    now: () => 1_000,
    serverFactory: async () => server,
    startedAt: 0,
    stderr: (line) => stderr.push(line),
    stdout: (line) => stdout.push(line),
    ...overrides.deps,
  };
  return {
    browser,
    chromium,
    deps,
    document,
    inputPath,
    outputPath,
    page,
    routeHandlers,
    server,
    stderr,
    stdout,
  };
};

describe("parseRenderPdfArgs", () => {
  it("requires --json and rejects missing or unknown arguments", () => {
    for (const argv of [
      [],
      ["--out", "x.pdf"],
      ["--json"],
      ["--json", "in.json", "--bogus"],
    ]) {
      expect(() => parseRenderPdfArgs(argv, "/tmp")).toThrow();
    }
  });

  it("replaces the input extension for a default output path", () => {
    expect(parseRenderPdfArgs(["--json", "resume.json"], "/tmp/work")).toEqual({
      jsonPath: resolve("/tmp/work/resume.json"),
      outPath: resolve("/tmp/work/resume.pdf"),
    });
  });

  it("appends .pdf when the input has no extension", () => {
    expect(parseRenderPdfArgs(["--json", "resume"], "/tmp/work").outPath).toBe(
      resolve("/tmp/work/resume.pdf"),
    );
  });

  it("resolves an explicit output path", () => {
    expect(
      parseRenderPdfArgs(
        ["--json", "in.json", "--out", "pdfs/out.pdf"],
        "/tmp/work",
      ),
    ).toEqual({
      jsonPath: resolve("/tmp/work/in.json"),
      outPath: resolve("/tmp/work/pdfs/out.pdf"),
    });
  });

  it("rejects identical input and output paths", () => {
    expect(() =>
      parseRenderPdfArgs(
        ["--json", "same.json", "--out", "same.json"],
        "/tmp/work",
      ),
    ).toThrow();
  });

  it("parses independent print-cap flags in either relative order", () => {
    expect(
      parseRenderPdfArgs(
        [
          "--print-projects",
          "3",
          "--json",
          "in.json",
          "--print-experiences",
          "1",
          "--out",
          "out.pdf",
        ],
        "/tmp/work",
      ),
    ).toEqual({
      jsonPath: resolve("/tmp/work/in.json"),
      outPath: resolve("/tmp/work/out.pdf"),
      printProjects: "3",
      printExperiences: "1",
    });

    expect(
      parseRenderPdfArgs(
        [
          "--json",
          "in.json",
          "--out",
          "out.pdf",
          "--print-experiences",
          "2",
          "--print-projects",
          "4",
        ],
        "/tmp/work",
      ),
    ).toEqual({
      jsonPath: resolve("/tmp/work/in.json"),
      outPath: resolve("/tmp/work/out.pdf"),
      printProjects: "4",
      printExperiences: "2",
    });
  });

  it("preserves leading zeroes in valid positive print-cap values", () => {
    expect(
      parseRenderPdfArgs(
        ["--json", "in.json", "--print-projects", "001"],
        "/tmp/work",
      ).printProjects,
    ).toBe("001");
  });

  it("rejects duplicate, missing, malformed, zero, and equals-form print caps", () => {
    for (const argv of [
      ["--json", "in.json", "--print-projects"],
      ["--json", "in.json", "--print-experiences"],
      ["--json", "in.json", "--print-projects", "0"],
      ["--json", "in.json", "--print-projects", "000"],
      ["--json", "in.json", "--print-experiences", "-1"],
      ["--json", "in.json", "--print-experiences", "+1"],
      ["--json", "in.json", "--print-projects", "1.5"],
      ["--json", "in.json", "--print-projects", " 1"],
      ["--json", "in.json", "--print-projects", "1 "],
      ["--json", "in.json", "--print-experiences", "abc"],
      ["--json", "in.json", "--print-experiences", "1e2"],
      ["--json", "in.json", "--print-projects=2"],
      ["--json", "in.json", "--print-experiences=1"],
      ["--json", "in.json", "--print-projects", "1", "--print-projects", "2"],
      [
        "--json",
        "in.json",
        "--print-experiences",
        "1",
        "--print-experiences",
        "2",
      ],
    ]) {
      expect(() => parseRenderPdfArgs(argv, "/tmp/work")).toThrow();
    }
  });
});

describe("static asset server", () => {
  let server;

  beforeEach(async () => {
    server = await createStaticServer();
  });

  afterEach(async () => {
    await server?.close();
    server = null;
  });

  it("binds explicit loopback on an ephemeral nonzero port", () => {
    const address = server.server.address();
    expect(address.address).toBe("127.0.0.1");
    expect(address.port).toBeGreaterThan(0);
    expect(server.origin).toBe(`http://127.0.0.1:${address.port}`);
  });

  it("maps /css-resume/ to index.html", async () => {
    const response = await fetch(`${server.origin}/css-resume/`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<html");
  });

  it("serves allowlisted assets with JavaScript and CSS MIME types", async () => {
    const cases = [
      ["/css-resume/js/app.js", /javascript/],
      ["/css-resume/js/vendor/embla-carousel.esm.js", /javascript/],
      ["/css-resume/css/style.css", /^text\/css/],
    ];
    for (const [path, mimePattern] of cases) {
      const response = await fetch(`${server.origin}${path}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toMatch(mimePattern);
    }
  });

  it("rejects non-allowlisted files and traversal outside the asset set", async () => {
    for (const path of [
      "/css-resume/package.json",
      "/css-resume/%2e%2e/SPEC.md",
      "/css-resume/css/%2e%2e/%2e%2e/SPEC.md",
      "/outside/",
    ]) {
      const response = await fetch(`${server.origin}${path}`);
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
    }
  });

  it("resolves the renderer root from the script location under a foreign cwd", async () => {
    const foreign = await makeTempDir();
    const scriptUrl = pathToFileURL(resolve("scripts/render-pdf.js")).href;
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import(${JSON.stringify(scriptUrl)}).then((m) => console.log(m.RENDERER_ROOT))`,
      ],
      { cwd: foreign, encoding: "utf8" },
    );
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(RENDERER_ROOT);
    expect(
      resolveRendererRoot("file:///tmp/example/scripts/render-pdf.js"),
    ).toBe(resolve("/tmp/example"));
  });
});

describe("renderPdf orchestration", () => {
  it("injects the document with function-argument structured clone and writes a PDF", async () => {
    const dir = await makeTempDir();
    const harness = await makeFakeHarness(dir);

    const code = await runCli(
      ["--json", harness.inputPath, "--out", harness.outputPath],
      harness.deps,
    );

    expect(code).toBe(0);
    expect(harness.chromium.launch).toHaveBeenCalledOnce();
    expect(harness.browser.newContext).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceWorkers: "block",
        viewport: { width: 1280, height: 720 },
      }),
    );
    expect(harness.page.emulateMedia).toHaveBeenCalledWith({ media: "print" });
    expect(harness.page.goto).toHaveBeenCalledWith(
      "http://127.0.0.1:41234/css-resume/",
      expect.objectContaining({ timeout: expect.any(Number) }),
    );
    expect(harness.page.addInitScript).toHaveBeenCalledWith(
      installResumeJson,
      harness.document,
    );
    expect(harness.page.waitForFunction).toHaveBeenCalled();
    expect(
      harness.page.waitForFunction.mock.invocationCallOrder[0],
    ).toBeLessThan(harness.page.pdf.mock.invocationCallOrder[0]);
    expect(harness.page.pdf).toHaveBeenCalledWith(
      expect.objectContaining({
        path: harness.outputPath,
        preferCSSPageSize: true,
        printBackground: true,
      }),
    );
    expect((await readFile(harness.outputPath)).subarray(0, 5).toString()).toBe(
      "%PDF-",
    );
    expect(harness.browser.close).toHaveBeenCalledOnce();
    expect(harness.server.close).toHaveBeenCalledOnce();
  });

  it("passes supplied print caps through the navigation query string", async () => {
    const cases = [
      {
        args: ["--print-projects", "3"],
        printExperiences: null,
        printProjects: "3",
      },
      {
        args: ["--print-experiences", "1"],
        printExperiences: "1",
        printProjects: null,
      },
      {
        args: ["--print-experiences", "2", "--print-projects", "4"],
        printExperiences: "2",
        printProjects: "4",
      },
    ];

    for (const testCase of cases) {
      const dir = await makeTempDir();
      const harness = await makeFakeHarness(dir);
      const code = await runCli(
        [
          "--json",
          harness.inputPath,
          "--out",
          harness.outputPath,
          ...testCase.args,
        ],
        harness.deps,
      );

      expect(code).toBe(0);
      const url = new URL(harness.page.goto.mock.calls[0][0]);
      expect(url.origin).toBe("http://127.0.0.1:41234");
      expect(url.pathname).toBe("/css-resume/");
      expect(url.searchParams.get("printProjects")).toBe(
        testCase.printProjects,
      );
      expect(url.searchParams.get("printExperiences")).toBe(
        testCase.printExperiences,
      );
    }
  });

  it("creates window.__CONFIG__ when absent and preserves an existing config", () => {
    const doc = { resume: { name: "Config Test" } };
    const oldConfig = window.__CONFIG__;
    try {
      delete window.__CONFIG__;
      installResumeJson(doc);
      expect(window.__CONFIG__.RESUME_JSON).toBe(doc);

      const existing = { API_BASE_URL: "/api" };
      window.__CONFIG__ = existing;
      installResumeJson(doc);
      expect(window.__CONFIG__).toBe(existing);
      expect(window.__CONFIG__.API_BASE_URL).toBe("/api");
      expect(window.__CONFIG__.RESUME_JSON).toBe(doc);
    } finally {
      if (oldConfig === undefined) delete window.__CONFIG__;
      else window.__CONFIG__ = oldConfig;
    }
  });
});

describe("network policy", () => {
  const invokeRoute = async (handler, url) => {
    const route = {
      abort: vi.fn(async () => {}),
      continue: vi.fn(async () => {}),
      request: () => ({ url: () => url }),
    };
    await handler(route);
    return route;
  };

  it("continues exact renderer-origin and data URLs", async () => {
    const dir = await makeTempDir();
    const harness = await makeFakeHarness(dir);
    await runCli(
      ["--json", harness.inputPath, "--out", harness.outputPath],
      harness.deps,
    );
    const handler = harness.routeHandlers[0];

    for (const url of [
      "http://127.0.0.1:41234/css-resume/css/style.css",
      "data:image/png;base64,iVBORw0KGgo=",
    ]) {
      const route = await invokeRoute(handler, url);
      expect(route.continue).toHaveBeenCalledOnce();
      expect(route.abort).not.toHaveBeenCalled();
    }
  });

  it("aborts remote origins, other schemes, and the localhost name literal", async () => {
    const dir = await makeTempDir();
    const harness = await makeFakeHarness(dir);
    await runCli(
      ["--json", harness.inputPath, "--out", harness.outputPath],
      harness.deps,
    );
    const handler = harness.routeHandlers[0];

    for (const url of [
      "https://example.com/profile.jpg",
      "http://127.0.0.1:9999/remote.jpg",
      "http://localhost:41234/css-resume/img/profile.jpg",
      "file:///tmp/image.png",
      "ftp://example.com/image.png",
    ]) {
      const route = await invokeRoute(handler, url);
      expect(route.abort).toHaveBeenCalledOnce();
      expect(route.continue).not.toHaveBeenCalled();
    }
  });
});

describe("failure classification", () => {
  const runFailure = async (overrides = {}, argvBuilder) => {
    const dir = await makeTempDir();
    const harness = await makeFakeHarness(dir, overrides);
    const argv = argvBuilder
      ? argvBuilder(harness)
      : ["--json", harness.inputPath, "--out", harness.outputPath];
    const code = await runCli(argv, harness.deps);
    return { ...harness, code };
  };

  it("maps dynamic import failure to exit 69", async () => {
    const { code } = await runFailure({
      deps: {
        importPlaywright: async () => {
          throw new Error("Cannot find module");
        },
      },
    });
    expect(code).toBe(69);
  });

  it("maps missing pinned Chromium executable to exit 69", async () => {
    const { code } = await runFailure({
      chromium: { executablePath: () => "/definitely/missing/chromium" },
    });
    expect(code).toBe(69);
  });

  it("maps chromium launch rejection to exit 69", async () => {
    const { code } = await runFailure({
      chromium: {
        executablePath: () => process.execPath,
        launch: vi.fn(async () => {
          throw new Error("launch failed");
        }),
      },
    });
    expect(code).toBe(69);
  });

  it("maps static-server bind or listen failure to exit 69", async () => {
    const { code } = await runFailure({
      deps: {
        serverFactory: async () => {
          throw new Error("listen failed");
        },
      },
    });
    expect(code).toBe(69);
  });

  it("maps malformed input JSON to nonzero outside 69 and 70", async () => {
    const dir = await makeTempDir();
    const inputPath = join(dir, "bad.json");
    await writeFile(inputPath, "{not json");
    const stderr = [];
    const code = await runCli(
      ["--json", inputPath, "--out", join(dir, "bad.pdf")],
      {
        stderr: (line) => stderr.push(line),
        stdout: () => {},
      },
    );
    expect(code).not.toBe(0);
    expect(code).not.toBe(69);
    expect(code).not.toBe(70);
  });

  it("maps invalid print-cap arguments to nonzero outside 69 and 70", async () => {
    const { code, stderr } = await runFailure({}, (harness) => [
      "--json",
      harness.inputPath,
      "--out",
      harness.outputPath,
      "--print-projects",
      "0",
    ]);
    expect(code).not.toBe(0);
    expect(code).not.toBe(69);
    expect(code).not.toBe(70);
    expect(stderr.join("\n")).not.toContain("SECRET-DO-NOT-LEAK");
  });

  it("maps navigation failure to nonzero outside 69 and 70", async () => {
    const { code } = await runFailure({
      page: {
        goto: vi.fn(async () => {
          throw new Error("navigation failed");
        }),
      },
    });
    expect(code).not.toBe(0);
    expect(code).not.toBe(69);
    expect(code).not.toBe(70);
  });

  it("maps a visible page error banner to nonzero outside 69 and 70", async () => {
    const { code } = await runFailure({
      page: {
        waitForFunction: vi.fn(async () => ({
          jsonValue: async () => ({ error: true }),
        })),
      },
    });
    expect(code).not.toBe(0);
    expect(code).not.toBe(69);
    expect(code).not.toBe(70);
  });

  it("maps missing render-done to nonzero outside 69 and 70", async () => {
    const { code } = await runFailure({
      page: {
        waitForFunction: vi.fn(async () => {
          throw new Error("timeout");
        }),
      },
    });
    expect(code).not.toBe(0);
    expect(code).not.toBe(69);
    expect(code).not.toBe(70);
  });

  it("maps overflow offenders to exit 70", async () => {
    const { code } = await runFailure({
      page: {
        evaluate: vi.fn(async () => [{ axis: "y", selector: "body" }]),
      },
    });
    expect(code).toBe(70);
  });

  it("maps multi-page PDF output to exit 70", async () => {
    const { code } = await runFailure({
      page: {
        pdf: vi.fn(async ({ path }) => {
          await writeFile(path, pdfWithPages(2));
        }),
      },
    });
    expect(code).toBe(70);
  });

  it("maps indeterminate PDF page counts to nonzero outside 69 and 70", async () => {
    for (const bytes of [pdfWithMissingLeaves(), pdfWithMismatchedCount()]) {
      const { code } = await runFailure({
        page: {
          pdf: vi.fn(async ({ path }) => {
            await writeFile(path, bytes);
          }),
        },
      });
      expect(code).not.toBe(0);
      expect(code).not.toBe(69);
      expect(code).not.toBe(70);
    }
  });

  it("does not count page-tree nodes as leaf pages", async () => {
    const { code } = await runFailure({
      page: {
        pdf: vi.fn(async ({ path }) => {
          await writeFile(path, pdfWithMissingLeaves());
        }),
      },
    });
    expect(code).not.toBe(0);
    expect(code).not.toBe(69);
    expect(code).not.toBe(70);
  });

  it("maps invalid PDF bytes to nonzero outside 69 and 70", async () => {
    const dir = await makeTempDir();
    const harness = await makeFakeHarness(dir, {
      page: {
        pdf: vi.fn(async ({ path }) => {
          await writeFile(path, "not a pdf");
        }),
      },
    });
    const code = await runCli(
      ["--json", harness.inputPath, "--out", harness.outputPath],
      harness.deps,
    );
    expect(code).not.toBe(0);
    expect(code).not.toBe(69);
    expect(code).not.toBe(70);
  });

  it("maps post-launch browser failure to nonzero outside 69 and 70", async () => {
    const { code } = await runFailure({
      page: {
        pdf: vi.fn(async () => {
          throw new Error("browser exploded");
        }),
      },
    });
    expect(code).not.toBe(0);
    expect(code).not.toBe(69);
    expect(code).not.toBe(70);
  });

  it("maps deadline breach to nonzero outside 69 and 70", async () => {
    const { code } = await runFailure({
      deps: {
        now: () => PDF_DEADLINE_MS + 1,
      },
    });
    expect(code).not.toBe(0);
    expect(code).not.toBe(69);
    expect(code).not.toBe(70);
  });
});

describe("controlled cleanup, privacy, and deadline accounting", () => {
  it("attempts browser and server cleanup without leaking document content", async () => {
    const dir = await makeTempDir();
    const harness = await makeFakeHarness(dir, {
      page: {
        waitForFunction: vi.fn(async () => ({
          jsonValue: async () => ({ error: true }),
        })),
      },
    });

    const code = await runCli(
      ["--json", harness.inputPath, "--out", harness.outputPath],
      harness.deps,
    );

    expect(code).not.toBe(0);
    expect(harness.browser.close).toHaveBeenCalledOnce();
    expect(harness.server.close).toHaveBeenCalledOnce();
    expect(harness.stderr.join("\n")).not.toContain("SECRET-DO-NOT-LEAK");
    expect(harness.stdout.join("\n")).not.toContain("SECRET-DO-NOT-LEAK");
  });

  it("passes positive bounded timeouts derived from the 25 second deadline", async () => {
    const dir = await makeTempDir();
    const harness = await makeFakeHarness(dir);
    await runCli(
      ["--json", harness.inputPath, "--out", harness.outputPath],
      harness.deps,
    );

    const launchTimeout = harness.chromium.launch.mock.calls[0][0].timeout;
    const gotoTimeout = harness.page.goto.mock.calls[0][1].timeout;
    const waitOptions = harness.page.waitForFunction.mock.calls[0][2];
    for (const timeout of [launchTimeout, gotoTimeout, waitOptions.timeout]) {
      expect(timeout).toBeGreaterThan(0);
      expect(timeout).toBeLessThanOrEqual(PDF_DEADLINE_MS);
    }
  });
});
