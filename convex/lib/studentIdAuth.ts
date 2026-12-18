import { ConvexError } from "convex/values";
import { Doc, Id } from "../_generated/dataModel";
import { QueryCtx, MutationCtx } from "../_generated/server";

const OBFUSCATION_KEY = "COMPSSA_QR_V1";

export function normalizeStudentId(value: string): string {
  return value.trim().toUpperCase();
}

/** Lightweight obfuscation only; not real security. */
export function decodeStudentIdPayload(payload: string): string {
  const cleaned = payload.trim();
  if (!cleaned) throw new ConvexError("Missing student ID payload.");

  let decoded: string;
  try {
    decoded = atob(cleaned);
  } catch {
    throw new ConvexError("Invalid student ID payload.");
  }

  let out = "";
  for (let i = 0; i < decoded.length; i++) {
    const code = decoded.charCodeAt(i) ^ OBFUSCATION_KEY.charCodeAt(i % OBFUSCATION_KEY.length);
    out += String.fromCharCode(code);
  }

  const studentId = normalizeStudentId(out);
  if (!studentId) throw new ConvexError("Invalid student ID payload.");
  if (studentId.length < 3 || studentId.length > 64) {
    throw new ConvexError("Invalid student ID payload.");
  }
  return studentId;
}

export type EligibleStudent = {
  ok: true;
  userId: Id<"users">;
  studentId: string;
  name: string;
  role: "student" | "candidate";
  isFirstLogin: boolean;
};

export type IneligibleStudent = {
  ok: false;
  reason: string;
  code: "not_found" | "ineligible_role" | "ineligible_level" | "missing_student_id";
};

export type StudentIdEligibility = EligibleStudent | IneligibleStudent;

/** Plain returned object (no Convex Doc) so it is safe from action/query ctx mismatch. */
function toEligibility(user: Doc<"users">, studentId: string): StudentIdEligibility {
  if (user.role === "ec" || user.role === "hod") {
    return { ok: false, reason: "This account must sign in with email and password.", code: "ineligible_role" };
  }
  if (user.role !== "student" && user.role !== "candidate") {
    return { ok: false, reason: "This account is not eligible for student ID sign-in.", code: "ineligible_role" };
  }
  if (typeof user.level === "number" && user.level < 200) {
    return {
      ok: false,
      reason: "Level 100 students should use the password sign-in option. Contact the EC if you need help.",
      code: "ineligible_level",
    };
  }
  return {
    ok: true,
    userId: user._id,
    studentId,
    name: user.name,
    role: user.role,
    isFirstLogin: user.isFirstLogin,
  };
}

/**
 * Shared eligibility check for student-ID/QR sign-in.
 * Works with query/mutation contexts.
 */
export async function getStudentIdEligibility(
  ctx: QueryCtx | MutationCtx,
  rawStudentId: string,
): Promise<StudentIdEligibility> {
  const studentId = normalizeStudentId(rawStudentId);
  if (!studentId) {
    return { ok: false, reason: "Student ID is required.", code: "missing_student_id" };
  }

  const user = await ctx.db
    .query("users")
    .withIndex("by_student_id", (q) => q.eq("studentId", studentId))
    .unique();

  if (!user) {
    return {
      ok: false,
      reason: "No account was found for this student ID. Contact the Electoral Commission.",
      code: "not_found",
    };
  }

  return toEligibility(user, studentId);
}

type LookupCtx = {
  runQuery: QueryCtx["runQuery"];
};

/** For action contexts (Convex Auth authorize) that cannot access ctx.db directly. */
export async function getStudentIdEligibilityFromAction(
  ctx: LookupCtx,
  rawStudentId: string,
): Promise<StudentIdEligibility> {
  const studentId = normalizeStudentId(rawStudentId);
  if (!studentId) {
    return { ok: false, reason: "Student ID is required.", code: "missing_student_id" };
  }

  const user = await ctx.runQuery(internalRefs.lookupUserByStudentId, { studentId });
  if (!user) {
    return {
      ok: false,
      reason: "No account was found for this student ID. Contact the Electoral Commission.",
      code: "not_found",
    };
  }

  return toEligibility(user as Doc<"users">, studentId);
}

// Set by studentAuth.ts to avoid circular top-level import issues.
export const internalRefs: {
  lookupUserByStudentId: any;
} = {
  lookupUserByStudentId: null,
};
