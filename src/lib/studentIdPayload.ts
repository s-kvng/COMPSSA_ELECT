/**
 * Lightweight client-side obfuscation for scanned student IDs.
 *
 * IMPORTANT: This is NOT real security. Anyone can reverse this from the client
 * bundle or replay requests. The backend still performs the real eligibility/auth
 * checks. HTTPS already protects transport.
 */
const OBFUSCATION_KEY = "COMPSSA_QR_V1";

export function normalizeStudentId(value: string): string {
  return value.trim().toUpperCase();
}

export function encodeStudentIdPayload(studentId: string): string {
  const normalized = normalizeStudentId(studentId);
  let out = "";
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i) ^ OBFUSCATION_KEY.charCodeAt(i % OBFUSCATION_KEY.length);
    out += String.fromCharCode(code);
  }
  // btoa expects binary string; values are ASCII-safe after XOR with ASCII key.
  return btoa(out);
}

export function looksLikeStudentId(value: string): boolean {
  const normalized = normalizeStudentId(value);
  return normalized.length >= 3 && normalized.length <= 64;
}
