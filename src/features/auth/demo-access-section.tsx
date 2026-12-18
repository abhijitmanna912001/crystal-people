import { connection } from "next/server";

import { DemoAccessButtons } from "./demo-access-buttons";
import { isDemoLoginEnabled } from "./demo-login";

/**
 * Shows the demo buttons only when demo login is enabled on the server.
 *
 * `connection()` makes this part of the page render per request, so the switch
 * is read when the page is served, not frozen at build time. Wrap it in
 * <Suspense> (the login page does): the rest of the page stays in the static
 * shell. The Server Actions check the same switch again themselves, so hiding
 * the buttons is a courtesy, not the protection.
 */
export async function DemoAccessSection() {
  await connection();
  if (!isDemoLoginEnabled()) return null;
  return <DemoAccessButtons />;
}
