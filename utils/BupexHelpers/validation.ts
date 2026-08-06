import { Rec } from './sfClient';

/** Groups records by a key field; also returns which keys had >1 record (duplicates). */
export function indexByKey(records: Rec[], keyField: string) {
  const byKey = new Map<string, Rec[]>();

  for (const rec of records) {
    const key = String(rec[keyField] ?? '').trim();
    if (!key) continue;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(rec);
  }

  const duplicates = new Map<string, Rec[]>();
  for (const [key, recs] of byKey) {
    if (recs.length > 1) duplicates.set(key, recs);
  }

  return { byKey, duplicates };
}

/**
 * Compares the set of keys present in source vs target. Returns keys
 * missing from target (source has it, target doesn't — a failed
 * migration) and keys extra in target (target has it, source doesn't —
 * orphaned/stale records).
 */
export function diffKeySets(sourceKeys: Iterable<string>, targetKeys: Iterable<string>) {
  const sourceSet = new Set(sourceKeys);
  const targetSet = new Set(targetKeys);

  const missingFromTarget = [...sourceSet].filter((k) => !targetSet.has(k));
  const extraInTarget = [...targetSet].filter((k) => !sourceSet.has(k));

  return { missingFromTarget, extraInTarget };
}

/**
 * Field-level comparison between an expected (transformed-from-source)
 * record and the actual record retrieved from the target.
 */
export function diffFields(
  expected: Rec,
  actual: Rec,
  fields: string[]
): { field: string; expected: unknown; actual: unknown }[] {
  const mismatches: { field: string; expected: unknown; actual: unknown }[] = [];

  for (const field of fields) {
    const expectedVal = normalize(expected[field]);
    const actualVal = normalize(actual[field]);
    if (expectedVal !== actualVal) {
      mismatches.push({ field, expected: expected[field], actual: actual[field] });
    }
  }

  return mismatches;
}

function normalize(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

/** Checks whether a record has any null/blank values among required fields. */
export function findMissingRequiredFields(record: Rec, requiredFields: string[]): string[] {
  return requiredFields.filter((f) => {
    const v = record[f];
    return v === null || v === undefined || String(v).trim() === '';
  });
}

/**
 * Verifies the PE-level external ID follows the documented convention:
 * zBU_PE_External_ID__c / zBU_Enrollment_Id__c = {emplid}_{plancode}
 * (per SKILL.md and edf_model.md). Returns true if the id matches the
 * expected construction from its two parts.
 */
export function isValidEnrollmentIdFormat(
  id: unknown,
  emplid: unknown,
  plancode: unknown
): boolean {
  if (!id || !emplid || !plancode) return false;
  return String(id).trim() === `${String(emplid).trim()}_${String(plancode).trim()}`;
}
