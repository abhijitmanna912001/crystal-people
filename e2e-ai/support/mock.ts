// The test side of the mocked OpenAI. The mock server itself runs in the global
// setup process (one for the whole run, on the port the Edge Function is
// configured to call); tests reach its recording and its scenario queue through
// a small control server on loopback.
import type { Scenario, SeenRequest } from "../../tests/support/mock-openai-server";

export const CONTROL_PORT = 54398;
const base = `http://127.0.0.1:${CONTROL_PORT}`;

async function post(path: string, body: unknown = {}): Promise<void> {
  const response = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`mock control ${path} failed: ${response.status}`);
}
export const mock = {
  /** Every request the mocked provider has received since the last reset. Review text only; the key is never recorded. */
  async requests(): Promise<SeenRequest[]> {
    const response = await fetch(`${base}/requests`);
    return (await response.json()) as SeenRequest[];
  },
  async calls(): Promise<number> {
    return (await mock.requests()).length;
  },
  /** The next requests get these scenarios, in order; after that, "ok". */
  queue: (...scenarios: Scenario[]) => post("/queue", { scenarios }),
  /** How long a "slow" scenario waits before answering. */
  slow: (ms: number) => post("/slow", { ms }),
  reset: () => post("/reset"),
};
