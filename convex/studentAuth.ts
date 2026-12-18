import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { decodeStudentIdPayload, getStudentIdEligibility, normalizeStudentId } from "./lib/studentIdAuth";

function maskStudentId(studentId: string): string {
  const normalized = normalizeStudentId(studentId);
  if (normalized.length <= 4) return normalized;
  return `${"*".repeat(Math.max(0, normalized.length - 4))}${normalized.slice(-4)}`;
}

function maskName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Student";
  return parts
    .map((part, index) => {
      if (index === 0) return part;
      if (part.length <= 1) return part;
      return `${part[0]}${"*".repeat(Math.min(part.length - 1, 4))}`;
    })
    .join(" ");
}

/**
 * Public endpoint used by the scan-login UI to validate a scanned payload before
 * attempting sign-in. It returns minimal confirmation details (masked) and does
 * not create a session.
 */
export const checkStudentIdPayload = query({
  args: {
    payload: v.string(),
  },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      studentIdMasked: v.string(),
      name: v.string(),
      role: v.union(v.literal("student"), v.literal("candidate")),
      alreadyLoggedInBefore: v.boolean(),
    }),
    v.object({
      ok: v.literal(false),
      reason: v.string(),
      code: v.union(
        v.literal("not_found"),
        v.literal("ineligible_role"),
        v.literal("ineligible_level"),
        v.literal("missing_student_id"),
        v.literal("invalid_payload"),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    let studentId: string;
    try {
      studentId = decodeStudentIdPayload(args.payload);
    } catch (error) {
      const reason =
        error instanceof ConvexError
          ? (error.data as string)
          : "Invalid student ID payload.";
      return {
        ok: false as const,
        reason,
        code: "invalid_payload" as const,
      };
    }

    const result = await getStudentIdEligibility(ctx, studentId);
    if (!result.ok) {
      return {
        ok: false as const,
        reason: result.reason,
        code: result.code,
      };
    }

    return {
      ok: true as const,
      studentIdMasked: maskStudentId(result.studentId),
      name: maskName(result.name),
      role: result.role,
      // "has already logged in" proxy: first login completed previously.
      alreadyLoggedInBefore: !result.isFirstLogin,
    };
  },
});

/**
 * Public mutation endpoint (exposable API) for server-side validation of a scanned
 * payload. This performs the same checks as the QR sign-in provider and can be
 * used by clients before calling Convex Auth signIn.
 *
 * Note: This does NOT create an auth session. Actual sign-in happens via
 * `signIn("student-id", { payload })`.
 */
export const validateStudentIdPayload = mutation({
  args: {
    payload: v.string(),
  },
  returns: v.object({
    ok: v.literal(true),
    studentIdMasked: v.string(),
    name: v.string(),
    role: v.union(v.literal("student"), v.literal("candidate")),
    alreadyLoggedInBefore: v.boolean(),
  }),
  handler: async (ctx, args) => {
    let studentId: string;
    try {
      studentId = decodeStudentIdPayload(args.payload);
    } catch (error) {
      const reason =
        error instanceof ConvexError
          ? (error.data as string)
          : "Invalid student ID payload.";
      throw new ConvexError(reason);
    }

    const result = await getStudentIdEligibility(ctx, studentId);
    if (!result.ok) {
      throw new ConvexError(result.reason);
    }

    // No session creation here. We only validate/expose the check.
    return {
      ok: true as const,
      studentIdMasked: maskStudentId(result.studentId),
      name: maskName(result.name),
      role: result.role,
      alreadyLoggedInBefore: !result.isFirstLogin,
    };
  },
});
