import { AsyncLocalStorage } from "async_hooks";

const context = new AsyncLocalStorage<string>();

/** Everything logged while `task` runs, including async work, is tagged with `id`. */
export const runWithLogId = <T>(id: string, task: () => T): T => context.run(id, task);

export const getLogId = (): string | undefined => context.getStore();
