/**
 * A long-lived psql session in the LOCAL database container, so a test can hold a
 * transaction open on one connection while another connection acts. Used for
 * the concurrency tests: a single pgTAP session can not interleave two writers.
 *
 * Everything run here is fixed test SQL against the local stack. Nothing here
 * can reach a hosted project (the container name is local, and there is no
 * network address in it).
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

const DB_CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_crystal-people";

export class PsqlSession {
  private readonly child: ChildProcessWithoutNullStreams;
  private buffer = "";
  private counter = 0;
  private readonly waiters: Array<() => void> = [];

  constructor() {
    // stderr is merged into stdout INSIDE the container. (Merging on the host is not enough:
    // `docker exec` carries the two streams separately, so an error could arrive after the marker.)
    this.child = spawn(
      "docker",
      ["exec", "-i", DB_CONTAINER, "sh", "-c", "exec psql -U postgres -d postgres -X -At -q 2>&1"],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      for (const wake of this.waiters.splice(0)) wake();
    });
    // Show SQLSTATE codes in errors, and keep going after an error.
    this.child.stdin.write("\\set VERBOSITY verbose\n\\set ON_ERROR_STOP off\n");
  }

  /** Sends SQL and resolves with everything it printed (errors included) once it has finished. */
  run(statements: string, timeoutMs = 20_000): Promise<string> {
    return this.start(statements, timeoutMs).done;
  }

  /**
   * Sends SQL without waiting. `done` resolves when the statements finish, which
   * for a statement blocked on a lock is only after the lock is released.
   */
  start(statements: string, timeoutMs = 20_000): { done: Promise<string>; finished: () => boolean } {
    const marker = `__done_${++this.counter}__`;
    let isFinished = false;
    this.child.stdin.write(`${statements}\n\\echo ${marker}\n`);
    const done = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`psql session timed out waiting for: ${statements.slice(0, 80)}`)), timeoutMs);
      const check = () => {
        const at = this.buffer.indexOf(marker);
        if (at === -1) {
          this.waiters.push(check);
          return;
        }
        clearTimeout(timer);
        isFinished = true;
        const output = this.buffer.slice(0, at);
        this.buffer = this.buffer.slice(at + marker.length).replace(/^\r?\n/, "");
        resolve(output.trim());
      };
      check();
    });
    return { done, finished: () => isFinished };
  }

  close(): void {
    this.child.stdin.end("\\q\n");
    this.child.kill();
  }
}
