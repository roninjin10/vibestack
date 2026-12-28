import type { OrderWorkerEnv } from "../alchemy.run.ts";
import { OrderBookDO } from "./worker.ts";

export { default } from "./worker.ts";

// spec/index.md, "Story: Reach the shop over HTTP"
export class CorruptOrderBook extends OrderBookDO {
  constructor(ctx: DurableObjectState, env: OrderWorkerEnv) {
    super(ctx, env);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS order_events (seq INTEGER PRIMARY KEY, event TEXT NOT NULL, by_role TEXT NOT NULL)",
    );
    ctx.storage.sql.exec("INSERT OR IGNORE INTO order_events VALUES (1, ?, ?)", "{not-json", "Shopper");
  }
}
