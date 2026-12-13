import { describe, expect, it } from "vitest";
import { resumeDocumentFixture } from "./fixtures/resumeDocument.js";

const expectNullableDisplayOrder = (rows) => {
  for (const row of rows) {
    expect(row).toHaveProperty("display_order");
    expect(row.display_order).toBeNull();
  }
};

describe("schema-v2 resume document fixture fidelity", () => {
  it("mirrors the backend golden document field shape", () => {
    const doc = resumeDocumentFixture();

    expect(Object.keys(doc).sort()).toEqual([
      "education",
      "education_key_points",
      "frameworks",
      "languages",
      "portfolio_key_points",
      "portfolio_projects",
      "portfolio_technologies",
      "resume",
      "skills",
      "work_experience_key_points",
      "work_experiences",
    ]);

    expect(doc.resume).toMatchObject({
      id: 0,
      visibility: "public",
      video: expect.any(String),
    });

    for (const row of [
      ...doc.education,
      ...doc.work_experiences,
      ...doc.portfolio_projects,
      ...doc.skills,
      ...doc.languages,
    ]) {
      expect(row.resume_id).toBe(0);
    }

    expectNullableDisplayOrder(doc.education);
    expectNullableDisplayOrder(doc.work_experiences);
    expectNullableDisplayOrder(doc.portfolio_projects);
    expectNullableDisplayOrder(doc.skills);
    expectNullableDisplayOrder(doc.languages);

    const educationRows = Object.values(doc.education_key_points).flat();
    const workRows = Object.values(doc.work_experience_key_points).flat();
    const projectPointRows = Object.values(doc.portfolio_key_points).flat();
    const technologyRows = Object.values(doc.portfolio_technologies).flat();
    const frameworkRows = Object.values(doc.frameworks).flat();

    expect(educationRows.length).toBeGreaterThan(0);
    expect(workRows.length).toBeGreaterThan(0);
    expect(projectPointRows.length).toBeGreaterThan(0);
    expect(technologyRows.length).toBeGreaterThan(0);
    expect(frameworkRows.length).toBeGreaterThan(0);

    expectNullableDisplayOrder(educationRows);
    expectNullableDisplayOrder(workRows);
    expectNullableDisplayOrder(projectPointRows);
    expectNullableDisplayOrder(technologyRows);
    expectNullableDisplayOrder(frameworkRows);

    for (const [parentId, rows] of Object.entries(doc.education_key_points)) {
      for (const row of rows) expect(String(row.education_id)).toBe(parentId);
    }
    for (const [parentId, rows] of Object.entries(
      doc.work_experience_key_points,
    )) {
      for (const row of rows)
        expect(String(row.work_experience_id)).toBe(parentId);
    }
    for (const [parentId, rows] of Object.entries(doc.portfolio_key_points)) {
      for (const row of rows)
        expect(String(row.portfolio_project_id)).toBe(parentId);
    }
    for (const [parentId, rows] of Object.entries(doc.portfolio_technologies)) {
      for (const row of rows)
        expect(String(row.portfolio_project_id)).toBe(parentId);
    }
    for (const [parentId, rows] of Object.entries(doc.frameworks)) {
      for (const row of rows) expect(String(row.language_id)).toBe(parentId);
    }

    expect(doc.portfolio_projects[0]).toHaveProperty("video_url");
  });
});
