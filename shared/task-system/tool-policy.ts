const normalizeLowercaseStringOrEmpty = (value: string | undefined): string => value?.trim().toLowerCase() ?? "";

const READ_ONLY_SHELL_COMMANDS = new Set([
  "cat",
  "file",
  "grep",
  "head",
  "ls",
  "pwd",
  "rg",
  "stat",
  "tail",
  "wc",
]);

const READ_ONLY_GIT_SUBCOMMANDS = new Set([
  "diff",
  "grep",
  "log",
  "ls-files",
  "rev-parse",
  "show",
]);

const READ_ONLY_GH_PR_SUBCOMMANDS = new Set(["checks", "diff", "list", "status", "view"]);
const READ_ONLY_GH_ISSUE_SUBCOMMANDS = new Set(["list", "status", "view"]);

const UNSAFE_RG_FLAGS = new Set(["--pre", "--pre-glob", "--hostname-bin"]);
const UNSAFE_GIT_LONG_FLAGS = [
  "--ext-diff",
  "--textconv",
  "--output",
  "--open-files-in-pager",
  "--paginate",
] as const;
const UNSAFE_GIT_GLOBAL_LONG_FLAGS = [
  "--paginate",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
  "--exec-path",
] as const;
const GIT_GREP_SHORT_VALUE_FLAGS = new Set(["e", "f", "m", "A", "B", "C"]);
const GIT_LOG_SHORT_VALUE_FLAGS = new Set(["n", "L", "S", "G", "l"]);
const GIT_DIFF_SHORT_VALUE_FLAGS = new Set(["L", "S", "G", "l"]);
// Covers argument expansion in Bash, zsh, cmd, and PowerShell.
const UNSAFE_UNQUOTED_SHELL_EXPANSIONS = new Set(["$", "*", "?", "{", "}", "[", "]", "@", "(", ")", "^", "~", "#"]);

/** Git global flags that consume the next token as their value, so that value
 * is not mistaken for the subcommand (`git -C /repo status`). */
const GIT_GLOBAL_FLAGS_WITH_VALUE = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
  "--exec-path",
]);

/** Git global flags that make any subcommand unsafe: `-c`/`--config-env` can
 * point core.pager, core.editor or alias.* at an arbitrary command,
 * `--exec-path` redirects git's own helper binaries, and
 * `-C`/`--git-dir`/`--work-tree`/`--namespace` move the operation off the
 * intended repository. Read-only-looking subcommands behind these must not be
 * treated as read-only. Case matters: `-c` sets config, `-C` changes directory. */
const UNSAFE_GIT_GLOBAL_FLAGS = new Set([
  "-p",
  "--paginate",
  "-c",
  "-C",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
  "--exec-path",
]);

export function readShellCommand(record: Record<string, unknown> | undefined): string | undefined {
  const command = record?.command ?? record?.cmd;
  if (typeof command !== "string") {
    return undefined;
  }
  const trimmed = command.trim();
  return trimmed || undefined;
}

function tokenizeSimpleShellCommand(command: string): string[] | undefined {
  // Expansion can inject unsafe options into an otherwise read-only command.
  if (/[;&|<>\n\r`]/.test(command) || command.includes("\\") || command.includes("%") || command.includes("!")) {
    return undefined;
  }
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | undefined;
  for (const char of command) {
    if (quote) {
      if (char === quote) {
        quote = undefined;
      } else {
        if (quote === '"' && char === "$") {
          return undefined;
        }
        current += char;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (UNSAFE_UNQUOTED_SHELL_EXPANSIONS.has(char)) {
      return undefined;
    }
    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += char;
  }
  if (quote) {
    return undefined;
  }
  if (current) {
    tokens.push(current);
  }
  return tokens.length > 0 ? tokens : undefined;
}

function isReadOnlySedCommand(tokens: readonly string[]): boolean {
  const args = tokens.slice(1);
  let sawSuppressAutoPrint = false;
  let expression: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (token === "-n" || token === "--quiet" || token === "--silent") {
      sawSuppressAutoPrint = true;
      continue;
    }
    if (token.startsWith("-") && token !== "-") {
      return false;
    }
    expression = token;
    const fileArgs = args.slice(index + 1);
    const hasOptionTerminator = fileArgs[0] === "--";
    const inputFiles = hasOptionTerminator ? fileArgs.slice(1) : fileArgs;
    return (
      sawSuppressAutoPrint &&
      /^(\d+|\$)(,(\d+|\$))?p$/.test(expression) &&
      (hasOptionTerminator || inputFiles.every((file) => !file.startsWith("-")))
    );
  }
  return false;
}

function hasUnsafeRipgrepFlag(tokens: readonly string[]): boolean {
  return tokens.some((token) => {
    return UNSAFE_RG_FLAGS.has(normalizeLowercaseStringOrEmpty(token).split("=", 1)[0]);
  });
}

/** Git accepts unambiguous prefixes of long options (e.g. `--open=echo` for
 * `--open-files-in-pager=echo`). Match any prefix of an unsafe long flag while
 * keeping the exact read-only `--text` flag distinct from `--textconv`. */
function isUnsafeGitLongFlag(token: string, unsafeFlags: readonly string[]): boolean {
  const normalized = normalizeLowercaseStringOrEmpty(token);
  if (!normalized.startsWith("--") || normalized.length <= 2) {
    return false;
  }
  const bare = normalized.includes("=") ? normalized.slice(0, normalized.indexOf("=")) : normalized;
  if (bare.length <= 2 || bare === "--text") {
    return false;
  }
  return unsafeFlags.some((flag) => flag.startsWith(bare));
}

function gitShortValueFlagsFor(subcommand: string): ReadonlySet<string> | undefined {
  if (subcommand === "grep") {
    return GIT_GREP_SHORT_VALUE_FLAGS;
  }
  if (subcommand === "log") {
    return GIT_LOG_SHORT_VALUE_FLAGS;
  }
  if (subcommand === "diff" || subcommand === "show") {
    return GIT_DIFF_SHORT_VALUE_FLAGS;
  }
  return undefined;
}

function hasUnsafeGitSubcommandFlag(subcommand: string, args: readonly string[]): boolean {
  const valueFlags = gitShortValueFlagsFor(subcommand);
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (!token) {
      continue;
    }
    if (token === "--") {
      break;
    }
    if (token.startsWith("--")) {
      if (isUnsafeGitLongFlag(token, UNSAFE_GIT_LONG_FLAGS)) {
        return true;
      }
      continue;
    }
    if (token.startsWith("-") && token.length > 1) {
      const chars = token.slice(1);
      for (let pos = 0; pos < chars.length; pos += 1) {
        const flag = chars[pos];
        if (flag === "o" || flag === "O") {
          return true;
        }
        if (valueFlags?.has(flag)) {
          if (pos + 1 === chars.length) {
            index += 1;
          }
          break;
        }
      }
    }
  }
  return false;
}

/** Resolve the real git subcommand, skipping global flags and their values.
 * Returns `unsafeFlag` when the invocation carries a flag that makes any
 * subcommand unsafe, so the caller fails closed instead of reading tokens[1]
 * and trusting a read-only-looking name. */
function resolveGitSubcommand(
  tokens: readonly string[],
): { subcommand: string; index: number } | { unsafeFlag: true } | undefined {
  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token) {
      continue;
    }
    // Everything after `--` is a pathspec, so no subcommand follows.
    if (token === "--") {
      return undefined;
    }
    if (token.startsWith("-")) {
      const bare = token.includes("=") ? token.slice(0, token.indexOf("=")) : token;
      if (
        UNSAFE_GIT_GLOBAL_FLAGS.has(bare) ||
        isUnsafeGitLongFlag(token, UNSAFE_GIT_GLOBAL_LONG_FLAGS) ||
        /^-[^-]*[cCp]/.test(token)
      ) {
        return { unsafeFlag: true };
      }
      if (!token.includes("=") && GIT_GLOBAL_FLAGS_WITH_VALUE.has(token)) {
        index += 1;
      }
      continue;
    }
    return { subcommand: normalizeLowercaseStringOrEmpty(token), index };
  }
  return undefined;
}

function isReadOnlyGitCommand(tokens: readonly string[]): boolean {
  const resolved = resolveGitSubcommand(tokens);
  if (!resolved || "unsafeFlag" in resolved) {
    return false;
  }
  const { subcommand, index } = resolved;
  const rest = tokens.slice(index + 1);
  if (hasUnsafeGitSubcommandFlag(subcommand, rest)) {
    return false;
  }
  // Git diff readers otherwise run converters or diff helpers from local configuration.
  // Require the guards first so neither can be consumed as another option's value.
  if (["diff", "show", "log"].includes(subcommand) &&
      (tokens[index + 1] !== "--no-textconv" || tokens[index + 2] !== "--no-ext-diff")) {
    return false;
  }
  if (READ_ONLY_GIT_SUBCOMMANDS.has(subcommand)) {
    return true;
  }
  return subcommand === "remote" && rest.length === 1 && rest[0] === "-v";
}

function isReadOnlyGhCommand(tokens: readonly string[]): boolean {
  if (
    tokens.some((token) => {
      const normalized = normalizeLowercaseStringOrEmpty(token);
      return (
        normalized === "--web" ||
        normalized.startsWith("--web=") ||
        /^-[a-z]*w[a-z]*(?:=.*)?$/.test(normalized)
      );
    })
  ) {
    return false;
  }
  const area = normalizeLowercaseStringOrEmpty(tokens[1]);
  const action = normalizeLowercaseStringOrEmpty(tokens[2]);
  if (area === "search") {
    return action.length > 0;
  }
  if (area === "pr") {
    return READ_ONLY_GH_PR_SUBCOMMANDS.has(action);
  }
  if (area === "issue") {
    return READ_ONLY_GH_ISSUE_SUBCOMMANDS.has(action);
  }
  return false;
}

export function isPlainReadOnlyShellCommand(command: string | undefined): boolean {
  if (!command) {
    return false;
  }
  const tokens = tokenizeSimpleShellCommand(command);
  if (!tokens) {
    return false;
  }
  const executable = normalizeLowercaseStringOrEmpty(tokens[0]);
  if (
    executable === "file" &&
    tokens.slice(1).some((token) => token.startsWith("--co") || /^-[^-]*C/.test(token))
  )
    return false;
  if (executable === "rg" && hasUnsafeRipgrepFlag(tokens)) {
    return false;
  }
  if (READ_ONLY_SHELL_COMMANDS.has(executable)) {
    return true;
  }
  if (executable === "sed") {
    return isReadOnlySedCommand(tokens);
  }
  if (executable === "git") {
    return isReadOnlyGitCommand(tokens);
  }
  if (executable === "gh") {
    return isReadOnlyGhCommand(tokens);
  }
  return false;
}

const READ_ONLY_TASK_TOOLS = new Set([
  "read", "grep", "glob", "find", "ls", "web_search", "web_fetch", "memory_search", "memory_get",
  "sessions_list", "sessions_watch", "sessions_history", "sessions_yield", "get_goal", "task_control",
  "read_file", "read_files", "search_content", "result_query", "list_directory",
  "context_read", "context_search", "context_understand", "memory_query", "memory_recall",
]);

export function isReadOnlyTaskTool(toolName: string, args?: unknown): boolean {
  const name = toolName.trim().toLowerCase();
  const record = args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : undefined;
  if (READ_ONLY_TASK_TOOLS.has(name)) return true;
  if (name === "session_status") return record?.readOnly === true || record?.model === undefined;
  if (name === "exec" || name === "bash") return isPlainReadOnlyShellCommand(readShellCommand(record));
  const action = typeof record?.action === "string" ? record.action.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
  if (name === "process") return ["list", "poll", "log"].includes(action);
  if (name === "subagents") return ["list", "info"].includes(action);
  return false;
}
