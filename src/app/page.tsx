import { redirect } from "next/navigation";

// The entry point sends everyone to the sign-in placeholder. The redirect is
// done here, not in next.config.ts, so the Cache Components config stays
// untouched. Role-based redirects arrive with real authentication.
export default function Home() {
  redirect("/login");
}
