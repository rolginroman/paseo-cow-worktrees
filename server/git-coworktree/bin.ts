import { accessSync, constants } from "node:fs";
import { homedir as defaultHomedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";

const BIN_NAME = process.platform === "win32" ? "git-coworktree.exe" : "git-coworktree";

function cleanEnvValue(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  let value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  if (value === "") return undefined;
  return value;
}

function homedir(env: NodeJS.ProcessEnv): string {
  const home = cleanEnvValue(env["HOME"]);
  return home ?? defaultHomedir();
}

function expandTilde(value: string, env: NodeJS.ProcessEnv): string {
  if (value === "~") return homedir(env);
  if (value.startsWith("~/")) return join(homedir(env), value.slice(2));
  return value;
}

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function pathEntries(env: NodeJS.ProcessEnv): string[] {
  const raw = cleanEnvValue(env["PATH"]);
  if (raw === undefined) return [];
  return raw
    .split(delimiter)
    .map((s) => s.trim())
    .filter(Boolean);
}

function fallbackDirs(env: NodeJS.ProcessEnv): string[] {
  const dirs: string[] = [];
  const gobin = cleanEnvValue(env["GOBIN"]);
  if (gobin) {
    const expanded = expandTilde(gobin, env);
    if (isAbsolute(expanded)) dirs.push(expanded);
  }
  const gopath = cleanEnvValue(env["GOPATH"]);
  if (gopath) {
    for (const segment of gopath
      .split(delimiter)
      .map((s) => s.trim())
      .filter(Boolean)) {
      const expanded = expandTilde(segment, env);
      if (isAbsolute(expanded)) dirs.push(join(expanded, "bin"));
    }
  }
  dirs.push(join(homedir(env), "go", "bin"), "/opt/homebrew/bin", "/usr/local/bin");
  return dirs;
}

export function resolveBin(env: NodeJS.ProcessEnv): string | null {
  const configuredRaw = cleanEnvValue(env["GIT_COWORKTREE_BIN"]);
  if (configuredRaw) {
    const configured = expandTilde(configuredRaw, env);
    if (isExecutable(configured)) return configured;
    console.error(`GIT_COWORKTREE_BIN is set but not executable: ${configured}`);
  }

  for (const dir of pathEntries(env)) {
    const candidate = join(dir, BIN_NAME);
    if (isExecutable(candidate)) return candidate;
  }

  for (const dir of fallbackDirs(env)) {
    const candidate = join(dir, BIN_NAME);
    if (isExecutable(candidate)) return candidate;
  }

  return null;
}
