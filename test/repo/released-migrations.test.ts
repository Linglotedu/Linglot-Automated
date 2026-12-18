import { describe, expect, it } from "vitest";
import { changedReleasedMigrations } from "../../scripts/repo-checks/released-migrations.js";

describe("changedReleasedMigrations", () => {
  it("allows a new migration", () => {
    expect(changedReleasedMigrations(["A\tpackages/core/migrations/010_new.sql"])).toEqual([]);
  });

  it.each([
    ["M\tpackages/core/migrations/001_core.sql", "packages/core/migrations/001_core.sql"],
    ["D\tpackages/ai/migrations/001_ai.sql", "packages/ai/migrations/001_ai.sql"],
    ["M\tpacks/linglot/features/x/migrations/001_x.sql", "packs/linglot/features/x/migrations/001_x.sql"],
  ])("refuses %s", (line, path) => {
    expect(changedReleasedMigrations([line])).toEqual([path]);
  });

  it("ignores other files", () => {
    expect(changedReleasedMigrations(["M\tpackages/core/src/a.ts", "M\tdocs/migrations/notes.md"])).toEqual([]);
  });
});
