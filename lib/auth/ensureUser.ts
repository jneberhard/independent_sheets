import { getCurrentUser } from "@/lib/currentUser";

/** Ensure the current trusted session has an active application account. */
export async function ensureUser() {
  const user = await getCurrentUser();
  if (!user) throw new Error("Unauthorized");
  return user;
}
