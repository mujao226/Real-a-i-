import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { PrismaAdapter } from "@auth/prisma-adapter";
import type { Adapter } from "next-auth/adapters";
import { prisma } from "@/lib/prisma";
import { encryptToken } from "@/lib/crypto";

const base = PrismaAdapter(prisma);

/** OAuth tokens are encrypted (AES-256-GCM) before they reach the database. */
const adapter: Adapter = {
  ...base,
  linkAccount: (account) =>
    base.linkAccount!({
      ...account,
      access_token: encryptToken(account.access_token) ?? undefined,
      refresh_token: encryptToken(account.refresh_token) ?? undefined,
      id_token: encryptToken(account.id_token) ?? undefined
    })
};

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter,
  session: { strategy: "database", maxAge: 60 * 60 * 24 * 7 },
  providers: [
    GitHub({
      clientId: process.env.AUTH_GITHUB_ID!,
      clientSecret: process.env.AUTH_GITHUB_SECRET!,
      authorization: {
        params: {
          // repo grants access to private repositories. For public-only use public_repo.
          scope: "read:user user:email repo"
        }
      }
    })
  ],
  callbacks: {
    session({ session, user }) {
      if (session.user) session.user.id = user.id;
      return session;
    }
  },
  trustHost: true
});
