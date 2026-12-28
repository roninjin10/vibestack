import type { DashboardWorkerEnv } from "../alchemy.run.ts";
import { TrackerDO } from "./worker.ts";

export { default } from "./worker.ts";

// spec/tracker.md, "Story: Edit through the dashboard"
export class CorruptTrackerDO extends TrackerDO {
  constructor(ctx: DurableObjectState, env: DashboardWorkerEnv) {
    super(ctx, env);
    const { sql } = ctx.storage;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS tracker_meta (id INTEGER PRIMARY KEY, tasks TEXT, owners TEXT, last_id INTEGER, now INTEGER, last TEXT)",
    );
    sql.exec("CREATE TABLE IF NOT EXISTS tracker_sent (idx INTEGER PRIMARY KEY, note TEXT)");
    sql.exec("CREATE TABLE IF NOT EXISTS projects_meta (id INTEGER PRIMARY KEY, state TEXT)");
    sql.exec("INSERT OR IGNORE INTO tracker_meta VALUES (1, '{bad', '[]', 0, 0, 'Clock')");
  }
}
