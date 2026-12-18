import { convexAuth } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { Password } from "@convex-dev/auth/providers/Password";
import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { decodeStudentIdPayload, getStudentIdEligibilityFromAction, internalRefs } from "./lib/studentIdAuth";
import { normalizeStudentId } from "./lib/studentIdAuth";

export const lookupUserByStudentIdForAuth = internalQuery({
  args: { studentId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("users")
      .withIndex("by_student_id", (q) => q.eq("studentId", normalizeStudentId(args.studentId)))
      .unique();
  },
});

// `ctx.runQuery` needs a generated FunctionReference, not the handler itself.
internalRefs.lookupUserByStudentId = internal.auth.lookupUserByStudentIdForAuth;

// Credentials providers do not go through createOrUpdateUser, so clear the
// first-login flag from authorize instead.
export const markStudentIdLoginComplete = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.userId, { isFirstLogin: false });
    return null;
  },
});

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Password,
    ConvexCredentials({
      id: "student-id",
      authorize: async (credentials, ctx) => {
        const rawPayload = credentials.payload;
        if (typeof rawPayload !== "string" || !rawPayload.trim()) {
          throw new ConvexError("Missing student ID payload.");
        }

        const studentId = decodeStudentIdPayload(rawPayload);
        const result = await getStudentIdEligibilityFromAction(ctx, studentId);
        if (!result.ok) throw new ConvexError(result.reason);

        await ctx.runMutation(internal.auth.markStudentIdLoginComplete, {
          userId: result.userId,
        });

        return { userId: result.userId };
      },
    }),
  ],
  callbacks: {
    async createOrUpdateUser(ctx, args) {
      if (args.existingUserId) {
        if (args.provider.id === "student-id") {
          const existing = await (ctx.db as any).get(args.existingUserId);
          if (existing?.isFirstLogin) {
            await (ctx.db as any).patch(args.existingUserId, { isFirstLogin: false });
          }
        }
        return args.existingUserId;
      }

      if (args.provider.id === "student-id") {
        throw new ConvexError("Student ID account was not found.");
      }

      const email = args.profile.email;
      if (!email) throw new ConvexError("Authentication provider did not supply an email address.");

      const preCreated = await (ctx.db as any)
        .query("users")
        .withIndex("by_email", (q: any) => q.eq("email", email))
        .unique();

      if (!preCreated) throw new ConvexError("Not registered. Contact your EC.");
      return preCreated._id;
    },
  },
});
