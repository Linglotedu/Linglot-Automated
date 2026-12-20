import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AI_PROMPTS_DIR, createAiGateway, registerAiSettings } from "@linglot/ai";
import { DB_FILE, isMoved, loadMachineConfig, openDatabase, SettingsRegistry, type AiClient, type Db } from "@linglot/core";
import { EvalResults, evalLine, GRADING_DEFAULTS, gradingSettingsSchema, runGradingEval, type GradingSettings } from "@linglot/pack-linglot";
import type { Command } from "./common.js";
import type { CliEnv } from "./env.js";

export const GRADING_EVAL_USAGE_VI = "Cách dùng: grading-eval --folder <thư mục bộ chấm thử> [--data <thư mục dữ liệu>]";

/** The AI the eval grades with: the test's fake, else the machine's real gateway (its keys, its budget and the grading share). */
function aiFor(env: CliEnv, db: Db, registry: SettingsRegistry, dataDir: string, mediaRoot: string): AiClient {
  if (env.ai) return env.ai;
  const host = env.createHost(loadMachineConfig(dataDir));
  return createAiGateway({
    db,
    clock: env.clock,
    settings: registry,
    getSecret: (name) => host.secrets.get(name),
    log: { warn: () => undefined },
    events: { emit: () => Promise.resolve() },
    promptsRoot: existsSync(join(env.assetsRoot, "prompts")) ? join(env.assetsRoot, "prompts") : AI_PROMPTS_DIR,
    mediaRoot,
  });
}

/**
 * `grading-eval --folder <path>` (Phase 3 plan, Task 9): grades the eval set (D-5) on this machine with the real vision
 * tier under the grading share of the AI budget, prints the agreement per level and writes each level's result to the
 * database, where the level gate reads it. The bot may keep running (the database is shared). Prints numbers only: no
 * photo, name or answer is printed, logged or kept (the normalised pages go to a temporary folder deleted at the end).
 */
export const gradingEval: Command = async (env, { flags, dataDir }) => {
  const folder = typeof flags.folder === "string" ? resolve(flags.folder) : undefined;
  if (folder === undefined) {
    env.err(GRADING_EVAL_USAGE_VI);
    return 64;
  }
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    env.err(`Không thấy thư mục ${folder}. / Folder not found.`);
    return 1;
  }
  if (isMoved(dataDir)) {
    env.err("Thư mục dữ liệu này đã chuyển sang máy khác (có MOVED.txt); chạy bộ chấm thử trên máy mới. / This data folder moved to another computer.");
    return 2;
  }
  const dbFile = join(dataDir, DB_FILE);
  if (!existsSync(dbFile)) {
    env.err(`Chưa có cơ sở dữ liệu trong ${dataDir}. / No database in this data folder.`);
    return 1;
  }
  const db = openDatabase(dbFile);
  const work = mkdtempSync(join(tmpdir(), "linglot-cham-thu-"));
  try {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'p_linglot_grading_eval'").get() === undefined) {
      env.err("Cơ sở dữ liệu chưa có bảng kết quả chấm thử: cập nhật bot lên bản mới và chạy bot một lần trước. / Update the bot and start it once first.");
      return 1;
    }
    const registry = new SettingsRegistry(db, { now: () => env.clock.now(), logger: { warn: () => {} } });
    registerAiSettings(registry);
    registry.register("grading", gradingSettingsSchema, GRADING_DEFAULTS);
    const set = registry.effective<GradingSettings>("grading");
    const ai = aiFor(env, db, registry, dataDir, work);
    env.out(`Đang chấm bộ chấm thử… / Grading the eval set…`);
    const run = await runGradingEval(folder, { ai, workDir: work, unsureBelow: set.unsureBelow, strictSpelling: set.strictSpelling }, env.clock.now());
    for (const p of run.pages) if (p.problem !== undefined) env.err(`Trang thứ ${p.index} không tính / Page ${p.index} not counted: ${p.problem}`);
    if (run.stoppedByBudget) env.err("Dừng giữa chừng: hết phần ngân sách AI tháng này dành cho chấm bài. / Stopped: the month's AI budget for grading is used up.");
    if (run.results.length === 0) {
      env.err("Không có trang nào chấm được, chưa ghi kết quả. / No page could be graded; nothing was written.");
      return 1;
    }
    new EvalResults(db).record(run.results);
    for (const r of run.results) env.out(evalLine(r, set.gate));
    env.out("Đã ghi kết quả; bot dùng ngay để quyết trình độ nào được gửi giáo viên. / Results written; the bot uses them at once for the level gate.");
    return run.stoppedByBudget ? 1 : 0;
  } finally {
    db.close();
    rmSync(work, { recursive: true, force: true });
  }
};
