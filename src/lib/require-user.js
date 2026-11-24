import { getServerSession } from "next-auth/next";
import { authOptions } from "./auth";

/**
 * The signed-in user, or null.
 *
 * `getServerSession` returns a session whose `user.id` can be undefined — a
 * token with no id in it, or a session that has been invalidated. Every route
 * that reads or writes a user's own data has to check that the id is there
 * before it queries with it, because `userId: undefined` is not "no user", it
 * is "every user whose id is undefined", which is a different and much worse
 * thing.
 */
export async function requireUser() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return null;
  return session.user;
}
