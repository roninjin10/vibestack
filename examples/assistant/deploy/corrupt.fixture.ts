import type { AssistantWorkerEnv } from "../alchemy.run.ts";
import { AssistantDO } from "./worker.ts";

export { default } from "./worker.ts";

// spec/assistant.md, "Story: Survive a restart"
export class CorruptAssistantDO extends AssistantDO {
  constructor(ctx: DurableObjectState, env: AssistantWorkerEnv) {
    super(ctx, env);
    ctx.storage.kv.put("state", { phase: "invalid" });
  }
}
