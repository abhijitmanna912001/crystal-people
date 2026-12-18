// The application's own HTTP surfaces, called directly with real tokens: the
// Edge Function and PostgREST. Used to arrange state quickly and to check what
// the API itself allows, apart from the browser. Tokens come from the global setup.
import { MANAGER_ID } from "./db";

type Role = "manager" | "employee" | "otherEmployee";
const env = () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  return { url, key };
};
export const tokens = (): Record<Role, string> => JSON.parse(process.env.AI_E2E_TOKENS ?? "{}") as Record<Role, string>;
export type Reply<T = Record<string, unknown>> = { status: number; body: T; headers: Headers };

async function call<T>(path: string, init: { method?: string; token?: string | null; body?: unknown; headers?: Record<string, string> } = {}): Promise<Reply<T>> {
  const { url, key } = env();
  const headers: Record<string, string> = { apikey: key, ...init.headers };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${url}${path}`, {
    method: init.method ?? "GET",
    headers,
    ...(init.body === undefined ? {} : { body: typeof init.body === "string" ? init.body : JSON.stringify(init.body) }),
  });
  const text = await response.text();
  let body: unknown = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text.slice(0, 200) };
  }
  return { status: response.status, body: body as T, headers: response.headers };
}

/** The Edge Function, exactly as the Next.js Server Action calls it. */
export const generate = (employeeId: string, role: Role | null = "manager", extra: Record<string, unknown> = {}) =>
  call<Record<string, unknown>>("/functions/v1/generate-insight", { method: "POST", token: role ? tokens()[role] : null, body: { employeeId, ...extra } });
export const rest = <T = unknown>(path: string, role: Role | null, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
  call<T>(`/rest/v1/${path}`, { ...init, token: role ? tokens()[role] : null });
export const rpc = <T = unknown>(name: string, role: Role | null, args: Record<string, unknown>) => call<T>(`/rest/v1/rpc/${name}`, { method: "POST", token: role ? tokens()[role] : null, body: args });

/** PATCH an insight as a manager. `prefer: return=representation` so the reply says which rows changed. */
export const patchInsight = (id: string, patch: Record<string, unknown>, role: Role = "manager") =>
  rest<Array<{ id: string }> | { code?: string }>(`ai_insights?id=eq.${id}&select=id`, role, { method: "PATCH", body: patch, headers: { Prefer: "return=representation" } });
export const approve = (id: string) => patchInsight(id, { status: "approved" });
export const reject = (id: string) => patchInsight(id, { status: "rejected" });
/** Replaces the wording of a draft (evidence untouched), so a test can recognise it in a page. */
export async function setSummary(id: string, content: Record<string, unknown>, summary: string) {
  return patchInsight(id, { content: { ...content, summary } });
}
export { MANAGER_ID };
