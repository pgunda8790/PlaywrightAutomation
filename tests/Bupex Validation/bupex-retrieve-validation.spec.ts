import { test, expect } from '@playwright/test';

import {
  indexByKey,
  diffKeySets,
  diffFields,
  findMissingRequiredFields,
} from '../../utils/BupexHelpers/validation';
import {
  SOURCE_QUERY,
  TARGET_QUERY,
  SOURCE_KEY_FIELD,
  TARGET_KEY_FIELD,
  REQUIRED_SOURCE_FIELDS,
  COMPARISON_FIELDS,
  DO_NOT_PICKUP_STATUS_CODES,
  transformSourceToExpected,
} from '../../utils/BupexHelpers/queries';
import { fetchRecords, Rec } from '../../utils/BupexHelpers/sfClient';

/**
 * BUPEX bulk EDA -> EDF migration validation.
 *
 * Scope: verifies that Program Enrollment data already correct in EDA
 * (hed__Program_Enrollment__c) was lifted-and-shifted into EDF
 * (LearnerProgram) accurately, completely, and without duplication.
 *
 * This does NOT validate whether the EDA PEs were the *correct* ones to
 * begin with — that's covered separately in pe-selection-rules.spec.ts.
 *
 * Field coverage: COMPARISON_FIELDS now includes the 4 Contact-sourced
 * LearnerProgram fields (Primary Academic Program, Expected Graduation Term,
 * Withdrawal Date, Degree Conferral Date) via a hed__Contact__r join in
 * SOURCE_QUERY — confirmed against crosswalk.csv rows 47/49/53/54.
 *
 * Known gaps (flagged, not silently worked around — see utils/queries.ts):
 * - LearningProgramPlan / AcademicTermEnrollment fields are still out of
 *   scope; no extraction query for either object was found in
 *   migration_soql.md, and the FK from LearnerProgram to
 *   AcademicTermEnrollment isn't documented anywhere.
 * - BUID field name discrepancy between crosswalk.csv and migration_soql.md
 *   is unresolved — this suite doesn't filter by BUID, so it isn't blocked
 *   on that, but flag it before any future test relies on BUID filtering.
 */

let sourceRecords: Rec[];
let targetRecords: Rec[];

test.beforeAll(async () => {
  await test.step('Fetch source (EDA hed__Program_Enrollment__c) records via the existing SF JWT connection', async () => {
    sourceRecords = await fetchRecords(SOURCE_QUERY);
    console.log(`  -> ${sourceRecords.length} source record(s) retrieved.`);
  });

  await test.step('Fetch target (EDF LearnerProgram) records via the existing SF JWT connection', async () => {
    targetRecords = await fetchRecords(TARGET_QUERY);
    console.log(`  -> ${targetRecords.length} target record(s) retrieved.`);
  });
});

test.describe('BUPEX bulk retrieve + transformation validation', () => {
  test('retrieves a non-empty set of records from both source and target', async () => {
    await test.step('Assert the source query returned at least one record', async () => {
      expect(sourceRecords.length, 'Expected source query to return records').toBeGreaterThan(0);
    });
    await test.step('Assert the target query returned at least one record', async () => {
      expect(targetRecords.length, 'Expected target query to return records').toBeGreaterThan(0);
    });
    console.log(`Retrieved ${sourceRecords.length} source / ${targetRecords.length} target records.`);
  });

  test('has no duplicate PE external IDs in the source dataset', async () => {
    const { duplicates } = await test.step('Index source records by zBU_PE_External_ID__c', async () =>
      indexByKey(sourceRecords, SOURCE_KEY_FIELD)
    );

    await test.step('Assert no PE external ID appears more than once', async () => {
      if (duplicates.size > 0) {
        console.error('Duplicate source keys found:', [...duplicates.keys()]);
        for (const [key, recs] of duplicates) {
          console.error(`  ${key}: ${recs.length} occurrences (Ids: ${recs.map((r) => r.Id).join(', ')})`);
        }
      }
      expect(duplicates.size, `Found ${duplicates.size} duplicate PE external ID(s) in source data`).toBe(0);
    });
  });

  test('has no duplicate enrollment IDs in the target dataset', async () => {
    const { duplicates } = await test.step('Index target records by zBU_Enrollment_Id__c', async () =>
      indexByKey(targetRecords, TARGET_KEY_FIELD)
    );

    await test.step('Assert no enrollment ID appears more than once', async () => {
      if (duplicates.size > 0) {
        console.error('Duplicate target keys found:', [...duplicates.keys()]);
        for (const [key, recs] of duplicates) {
          console.error(`  ${key}: ${recs.length} occurrences (Ids: ${recs.map((r) => r.Id).join(', ')})`);
        }
      }
      expect(duplicates.size, `Found ${duplicates.size} duplicate enrollment ID(s) in target data`).toBe(0);
    });
  });

  test('has no missing required fields on any source record', async () => {
    const incomplete = await test.step(`Check every source record for missing required fields (${REQUIRED_SOURCE_FIELDS.join(', ')})`, async () => {
      const result: { key: string; missing: string[] }[] = [];
      for (const rec of sourceRecords) {
        const missing = findMissingRequiredFields(rec, REQUIRED_SOURCE_FIELDS);
        if (missing.length > 0) {
          result.push({ key: String(rec[SOURCE_KEY_FIELD]), missing });
        }
      }
      return result;
    });

    await test.step('Assert zero incomplete source records', async () => {
      if (incomplete.length > 0) {
        console.error(`${incomplete.length} source record(s) missing required fields:`);
        console.table(incomplete.slice(0, 20));
      }
      expect(incomplete.length, `${incomplete.length} source record(s) had missing required data`).toBe(0);
    });
  });

  test('every source PE has a corresponding target LearnerProgram (no missing migrations)', async () => {
    const { sourceByKey, targetByKey } = await test.step('Index both datasets by their respective join keys', async () => ({
      sourceByKey: indexByKey(sourceRecords, SOURCE_KEY_FIELD).byKey,
      targetByKey: indexByKey(targetRecords, TARGET_KEY_FIELD).byKey,
    }));

    const { missingFromTarget, extraInTarget } = await test.step('Diff source keys against target keys', async () =>
      diffKeySets(sourceByKey.keys(), targetByKey.keys())
    );

    await test.step('Assert no source PE is missing from the target (no failed migrations)', async () => {
      if (missingFromTarget.length > 0) {
        console.error(
          `${missingFromTarget.length} PE(s) present in source but missing from target:`,
          missingFromTarget.slice(0, 20)
        );
      }
      if (extraInTarget.length > 0) {
        console.warn(
          `${extraInTarget.length} enrollment(s) present in target but not in source (orphaned/stale?):`,
          extraInTarget.slice(0, 20)
        );
      }

      expect(missingFromTarget.length, `${missingFromTarget.length} record(s) failed to migrate from source to target`).toBe(0);

      // Extra-in-target is a warning, not a hard failure by default. Uncomment
      // to enforce strict 1:1 parity if your migration should never orphan records:
      // expect(extraInTarget.length, `${extraInTarget.length} unexpected extra record(s) in target`).toBe(0);
    });
  });

  test('every matched record was transformed correctly (field-level comparison)', async () => {
    const { sourceByKey, targetByKey } = await test.step('Index both datasets by their respective join keys', async () => ({
      sourceByKey: indexByKey(sourceRecords, SOURCE_KEY_FIELD).byKey,
      targetByKey: indexByKey(targetRecords, TARGET_KEY_FIELD).byKey,
    }));

    const allMismatches = await test.step(`Diff each matched record's fields (${COMPARISON_FIELDS.length} fields via transformSourceToExpected)`, async () => {
      const result: { key: string; fields: { field: string; expected: unknown; actual: unknown }[] }[] = [];

      for (const [key, sourceRecs] of sourceByKey) {
        const targetRecs = targetByKey.get(key);
        if (!targetRecs) continue; // already reported as "missing from target" above

        const expected = transformSourceToExpected(sourceRecs[0]);
        const actual = targetRecs[0];

        const mismatches = diffFields(expected, actual, COMPARISON_FIELDS);
        if (mismatches.length > 0) {
          result.push({ key, fields: mismatches });
        }
      }
      return result;
    });

    await test.step('Assert zero field-level transformation mismatches', async () => {
      if (allMismatches.length > 0) {
        console.error(`${allMismatches.length} record(s) had field-level transformation mismatches:`);
        console.table(
          allMismatches.slice(0, 20).flatMap((m) =>
            m.fields.map((f) => ({ enrollmentId: m.key, field: f.field, expected: f.expected, actual: f.actual }))
          )
        );
      }

      expect(
        allMismatches.length,
        `${allMismatches.length} of ${sourceByKey.size} record(s) were transformed incorrectly`
      ).toBe(0);
    });
  });

  test('no active-looking target LearnerProgram traces back to a do-not-pickup source status', async () => {
    // Cross-check: if a source PE's status is one that should have been
    // retired (CN/DC/DM/SP/DE per pe_selection_rules.md + value_maps.md),
    // its migrated LearnerProgram.Status should reflect that same
    // terminal code, not something that looks newly active.
    const { sourceByKey, targetByKey } = await test.step('Index both datasets by their respective join keys', async () => ({
      sourceByKey: indexByKey(sourceRecords, SOURCE_KEY_FIELD).byKey,
      targetByKey: indexByKey(targetRecords, TARGET_KEY_FIELD).byKey,
    }));

    const suspiciousRecords = await test.step(`Find do-not-pickup source PEs (${DO_NOT_PICKUP_STATUS_CODES.join('/')}) whose target status doesn't match`, async () => {
      const result: { key: string; sourceStatus: string; targetStatus: string }[] = [];

      for (const [key, sourceRecs] of sourceByKey) {
        const sourceStatus = String(sourceRecs[0]['zBU_ProgramStatus__c'] ?? '');
        if (!DO_NOT_PICKUP_STATUS_CODES.includes(sourceStatus)) continue;

        const targetRecs = targetByKey.get(key);
        if (!targetRecs) continue;

        const targetStatus = String(targetRecs[0]['Status'] ?? '');
        if (targetStatus !== sourceStatus) {
          result.push({ key, sourceStatus, targetStatus });
        }
      }
      return result;
    });

    await test.step('Assert zero mismatched do-not-pickup migrations', async () => {
      if (suspiciousRecords.length > 0) {
        console.error('Do-not-pickup source PE(s) with mismatched target status:');
        console.table(suspiciousRecords);
      }

      expect(
        suspiciousRecords.length,
        `${suspiciousRecords.length} do-not-pickup source PE(s) migrated with an unexpected target status`
      ).toBe(0);
    });
  });
});
