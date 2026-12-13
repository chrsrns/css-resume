import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path) => readFileSync(path, "utf8");

describe("renderer documentation contract", () => {
  it("documents schema-v2 JSON mode input shapes and row filtering ownership", () => {
    const readme = read("README.md");
    expect(readme).toContain("schema_version: 2");
    expect(readme).toContain("envelope");
    expect(readme).toContain("bare document");
    expect(readme).toContain("active: false");
    expect(readme).toMatch(/caller.*filter|filter.*caller/i);
  });

  it("documents the PDF CLI, output default, exit boundary, and install order", () => {
    const readme = read("README.md");
    for (const required of [
      "npm run pdf",
      "node scripts/render-pdf.js",
      "--json <file>",
      "--out <file>",
      "exit 69",
      "input extension",
    ]) {
      expect(readme).toContain(required);
    }
    const npmInstall = readme.indexOf("npm install");
    const browserInstall = readme.indexOf(
      "npx playwright-core install chromium",
    );
    expect(npmInstall).toBeGreaterThanOrEqual(0);
    expect(browserInstall).toBeGreaterThan(npmInstall);
  });

  it("documents the loopback/data-only network policy", () => {
    const readme = read("README.md");
    expect(readme).toContain("127.0.0.1");
    expect(readme).toContain("data:");
    expect(readme).toMatch(/remote.*http|http.*remote/i);
  });

  it("documents linear WebSocket backoff in agent notes", () => {
    if (!existsSync("AGENTS.md")) return;
    const agents = read("AGENTS.md");
    expect(agents).toMatch(/WebSocket reconnect: max 5, linear backoff/);
    expect(agents).not.toMatch(
      /WebSocket reconnect: max 5, exponential backoff/,
    );
  });
});
