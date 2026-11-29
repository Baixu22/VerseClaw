import { TaskSystemStore } from "file:///C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/shared/task-system/store.ts";
import { resolveTaskDomain } from "file:///C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/shared/task-system/identity.ts";
const store = new TaskSystemStore(resolveTaskDomain("D:\\tmp\\tf1003-tf1008-20261129\\mechanism-final-r2\\baseline-replay\\c01-restart-01-simple-masking-2"));
const claim = store.binding("agent:main:c01-restart-01", "g-106042").claim;
store.beginRun(claim, "interrupted-run"); store.close(); process.exit(0);
