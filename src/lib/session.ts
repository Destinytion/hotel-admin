import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { count } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db, schema } from "@/db";
import { UserError } from "@/lib/result";

/** The signed-in session, checked against the database. Null when signed out. */
export const getSession = cache(async () =>
  auth.api.getSession({ headers: await headers() }),
);

/**
 * Use at the top of anything that reads or changes data.
 * Sends signed-out visitors to the login page.
 */
export async function requireUser() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session.user;
}

/** A superadmin can add and remove logins and reset passwords. Everyone else is "staff". */
// "admin" is what logins have always been given; the live owner login is "superadmin".
export const isSuperadmin = (user: { role?: string | null }) => user.role === "admin" || user.role === "superadmin";

/** Like requireUser, for what only a superadmin may do. */
export async function requireSuperadmin() {
  const user = await requireUser();
  if (!isSuperadmin(user)) throw new UserError("Only a superadmin can do this.");
  return user;
}

/*
  A login made with a username has no email, but the login library needs one:
  it gets this stand-in, which can never receive mail (.invalid is reserved).
*/
export const usernameEmail = (name: string) => `${name}@username.invalid`;
export const isStandInEmail = (email: string) => email.endsWith("@username.invalid");

export async function countUsers() {
  const [row] = await db.select({ total: count() }).from(schema.users);
  return row.total;
}
