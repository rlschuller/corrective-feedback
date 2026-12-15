import { spawn } from "node:child_process";

const MAX_OUTPUT = 1_000_000;

export function runCli(command: string, cwd: string, args: string[], input: string, signal: AbortSignal): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"], signal });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
      if (stdout.length > MAX_OUTPUT) child.kill();
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { if (stderr.length < 4000) stderr += chunk; });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (signal.aborted) reject(signal.reason ?? new Error("Review cancelled"));
      else if (error.code === "ENOENT") reject(new Error(`Reviewer CLI not found: ${command}`));
      else reject(error);
    });
    child.on("close", (code) => {
      if (signal.aborted) reject(signal.reason ?? new Error("Review cancelled"));
      else if (stdout.length > MAX_OUTPUT) reject(new Error("Reviewer CLI output is too large"));
      else resolve({ code, stdout, stderr });
    });
    // Prose travels over stdin, never argv.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
