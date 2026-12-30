// src/lib/profile-codec.ts
//
// The persistence boundary's codec. The in-memory profile is always a plain
// `LocalProfile` object; this wraps its JSON text in a versioned storage marker.
//
// Current format:
//     MOODPROFILE|3|json|<plain JSON string of the profile>
//
// This is a versioned storage marker, NOT encryption or tamper protection:
// same-origin JavaScript can read the profile directly.

export const RECORD_MARKER = 'MOODPROFILE|';
const CURRENT_PREFIX = 'MOODPROFILE|3|json|';

export type DecodeResult =
  | { ok: true; json: string }
  | { ok: false; reason: 'not-a-record' | 'unsupported-version' | 'unsupported-codec' | 'corrupt' };

/** Encodes profile JSON as a versioned plain-JSON storage record (v3). */
export function encodeProfileRecord(json: string): string | null {
  if (typeof json !== 'string' || json.length === 0) return null;
  return CURRENT_PREFIX + json;
}

/** Decodes v3 plain-JSON records, returning a specific failure reason for
 * unsupported or unreadable input. Never throws. */
export function decodeProfileRecord(raw: string): DecodeResult {
  if (!raw.startsWith(RECORD_MARKER)) return { ok: false, reason: 'not-a-record' };
  const parts = raw.split('|', 3);
  if (parts[1] === '3') {
    if (parts[2] !== 'json') return { ok: false, reason: 'unsupported-codec' };
    const json = raw.slice(CURRENT_PREFIX.length);
    if (json.length === 0) return { ok: false, reason: 'corrupt' };
    try {
      JSON.parse(json);
      return { ok: true, json };
    } catch {
      return { ok: false, reason: 'corrupt' };
    }
  }
  return { ok: false, reason: 'unsupported-version' };
}
