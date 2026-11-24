import { PrismaAdapter } from "@next-auth/prisma-adapter";
import GoogleProvider from "next-auth/providers/google";
import CredentialsProvider from "next-auth/providers/credentials";
import { prisma } from "./prisma";
import { assertSecureServerConfig } from "./secrets";
import { hashPassword, needsRehash, normalizeEmail, verifyPassword } from "./password";
import { SIGNUP_BONUS_CREDITS, UserService } from "./services/user";

/**
 * Wrap an adapter so that a database failure during sign-in is logged with
 * its reason attached.
 *
 * next-auth catches everything that goes wrong in the OAuth callback and turns
 * it into a redirect back to the sign-in page. The browser therefore sees
 * nothing but a dead end, and without this the reason never reaches the log
 * either — the only symptom is that the visitor ends up where they started.
 */
function withLogging(adapter) {
  return Object.fromEntries(
    Object.entries(adapter).map(([name, fn]) => [
      name,
      typeof fn === "function"
        ? async (...args) => {
            try {
              return await fn(...args);
            } catch (err) {
              console.error(`[auth] database call "${name}" failed:`, err);
              throw err;
            }
          }
        : fn,
    ])
  );
}

/**
 * Wrap the adapter's account creation so the welcome bonus is recorded in the
 * credit ledger.
 *
 * The account is created with no credits, and the bonus is then applied
 * through the one function that is allowed to move a balance — so the ledger
 * and the balance can never disagree about how the account started.
 */
function withSignupBonus(adapter) {
  return {
    ...adapter,
    async createUser(data) {
      const user = await adapter.createUser({ ...data, credits: 0 });
      try {
        await UserService.applyCreditChange(user.id, {
          amount: SIGNUP_BONUS_CREDITS,
          type: "bonus",
          note: "Welcome bonus",
          reference: `signup:${user.id}`,
        });
      } catch (err) {
        // The account exists and works. A missing bonus must not block the
        // sign-in, so the failure is logged and the user carries on with no
        // starting credits.
        console.error("[auth] Could not record the signup bonus:", err);
      }
      return user;
    },
  };
}

const adapter = withSignupBonus(withLogging(PrismaAdapter(prisma)));

/**
 * A hash of a value nobody knows, used to spend the same amount of time when
 * an email address has no account. Without it, the response time would reveal
 * which addresses are registered.
 *
 * Computed once and then reused, so the cost is paid on the first sign-in
 * attempt rather than on every module load.
 */
let dummyHashPromise = null;
function getDummyHash() {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword(`timing-equalizer-${crypto.randomUUID()}`);
  }
  return dummyHashPromise;
}

/**
 * Thrown when a session no longer matches the account it belongs to.
 *
 * The account's `sessionVersion` is bumped to end every session at once —
 * "sign out everywhere", or a password change. A cookie issued before the
 * bump carries the old version, and the two no longer match.
 *
 * It has to be a distinct class, because the surrounding `catch` treats a
 * database that cannot be reached as "carry on with the token you have" — the
 * wrong thing to do for a session that has been deliberately ended.
 */
class SessionInvalidatedError extends Error {
  constructor(message = "Session invalidated") {
    super(message);
    this.name = "SessionInvalidatedError";
  }
}

export const authOptions = {
  adapter,
  session: {
    strategy: "jwt",
  },
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    }),
    // The email provider is a CredentialsProvider, whose factory hardcodes
    // the id "credentials" and parks this config in `options`. next-auth
    // resolves the real id from `options.id` when it parses the provider
    // list, so "email" here ends up as a distinct, routable provider.
    CredentialsProvider({
      id: "email",
      name: "Email",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const email = normalizeEmail(credentials?.email);
        const password =
          typeof credentials?.password === "string" ? credentials.password : "";

        // One message for every failure below, so the response cannot be used
        // to work out whether an address has an account or whether the
        // password was simply wrong.
        const invalid = new Error("Invalid email or password");

        if (!email || !password) throw invalid;

        const dbUser = await prisma.user.findUnique({ where: { email } });

        if (!dbUser || !dbUser.password) {
          // Spend the time a real verification would take, so a missing
          // account is not distinguishable by how quickly it fails.
          await verifyPassword(password, await getDummyHash());
          throw invalid;
        }

        const matches = await verifyPassword(password, dbUser.password);
        if (!matches) throw invalid;

        // The work factor may have been raised since this password was set.
        // Re-hash it now that the plaintext is available.
        if (needsRehash(dbUser.password)) {
          try {
            const upgraded = await hashPassword(password);
            await prisma.user.update({
              where: { id: dbUser.id },
              data: { password: upgraded },
            });
          } catch (err) {
            // A failed upgrade must not block a valid sign-in.
            console.warn("[auth] Could not upgrade password hash:", err?.message);
          }
        }

        return {
          id: dbUser.id,
          name: dbUser.name,
          email: dbUser.email,
          image: dbUser.image || null,
          credits: dbUser.credits,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger, session }) {
      // A missing or placeholder NEXTAUTH_SECRET means every session cookie is
      // forgeable. Throwing here fails the request closed: next-auth swallows
      // the error and clears the session, so an attacker-supplied token is
      // never turned into a trusted session.
      assertSecureServerConfig();

      if (user) {
        token.id = user.id;
        token.credits = user.credits;
      }
      if (trigger === "update" && session) {
        if (session.credits !== undefined) token.credits = session.credits;
        if (session.theme !== undefined) token.theme = session.theme;
      }
      const userId = token.id || token.sub;
      if (userId) {
        token.id = userId;
        try {
          // The account row is re-read on every request. That is what makes a
          // renamed profile, a new theme or a new balance appear in the
          // session straight away rather than at the next sign-in — and it is
          // also where an invalidated session is caught.
          const dbUser = await prisma.user.findUnique({
            where: { id: userId },
            select: {
              credits: true,
              name: true,
              theme: true,
              preferredStyle: true,
              preferredColor: true,
              preferredOptions: true,
              sessionVersion: true,
            },
          });
          if (dbUser) {
            if (
              token.sessionVersion !== undefined &&
              Number(dbUser.sessionVersion) !== Number(token.sessionVersion)
            ) {
              throw new SessionInvalidatedError();
            }
            token.sessionVersion = dbUser.sessionVersion;
            token.credits = dbUser.credits;
            token.name = dbUser.name;
            token.theme = dbUser.theme;
            token.preferredStyle = dbUser.preferredStyle;
            token.preferredColor = dbUser.preferredColor;
            token.preferredOptions = dbUser.preferredOptions;
          }
        } catch (err) {
          if (err instanceof SessionInvalidatedError) throw err;
          // The database could not be read. That is a transient failure, not
          // a reason to end somebody's session.
          console.warn(
            "[auth] Could not refresh the session from the database:",
            err?.message
          );
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && token) {
        session.user.id = token.id || token.sub;
        session.user.credits = token.credits;
        session.user.name = token.name ?? session.user.name;
        session.user.theme = token.theme ?? null;
        session.user.preferredStyle = token.preferredStyle ?? null;
        session.user.preferredColor = token.preferredColor ?? null;
        session.user.preferredOptions = token.preferredOptions ?? null;
      }
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
  pages: {
    signIn: "/login",
    // next-auth's own error page says only "there was a problem", which is no
    // help when the problem is a deployment aimed at the wrong database. This
    // route classifies the failure and hands the login page a category it can
    // explain in words.
    error: "/auth/failure",
  },
};
