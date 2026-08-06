import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';

import { PE_SELECTION_CASES } from '../../utils/BupexHelpers/peSelectionCases';
import { loadStudentPayload, selectProgramEnrollments, planDisplayName } from '../../utils/BupexHelpers/peSelection';

/**
 * PE selection rules — validated case matrix (pe_selection_rules.md).
 *
 * Scope: verifies that, given a raw CS/CDM student JSON, the deterministic
 * port of utils/SKILL.md Step 1 (current term, supersession, dual-degree,
 * completed-program-within-3-terms, do-not-pickup partitions — see
 * utils/BupexHelpers/peSelection.ts) produces the correct set of Program
 * Enrollments for each of the 9 validated worked cases.
 *
 * This is upstream of and separate from bupex-retrieve-validation.spec.ts,
 * which assumes the EDA PEs are already correct and only checks the
 * EDA -> EDF migration/transformation.
 */

const SAMPLE_DIR = path.resolve(__dirname, '../../data/BuPex Data/sample_payloads');

test.describe('PE selection rules — validated case matrix', () => {
  for (const testCase of PE_SELECTION_CASES) {
    test(`${testCase.uid} (${testCase.shape}) selects the correct PEs`, async () => {
      const samplePath = path.join(SAMPLE_DIR, `${testCase.uid}.json`);

      if (!fs.existsSync(samplePath)) {
        test.skip(true, `No sample payload found at ${samplePath}`);
        return;
      }

      const { payload, asOfDate } = await test.step('Load the CS/CDM sample payload and its as-of date', async () => {
        const loaded = loadStudentPayload(samplePath);
        console.log(`Loaded ${testCase.uid} — evaluating as of ${loaded.asOfDate.toISOString().slice(0, 10)}`);
        return loaded;
      });

      const { pes, dropped } = await test.step('Run Step 1 PE selection (current term, supersession, dual-degree, do-not-pickup)', async () => {
        const result = selectProgramEnrollments(payload, asOfDate);
        console.log(`  -> Selected: ${result.pes.map(planDisplayName).join(', ') || '(none)'}`);
        console.log(`  -> Dropped:  ${result.dropped.flatMap((d) => d.planDescriptions).join(', ') || '(none)'}`);
        for (const note of result.dataQualityNotes) console.log(`  -> Data-quality note: ${note}`);
        return result;
      });

      await test.step(`Assert the expected plan(s) are present: ${testCase.expectedPlans.join(', ') || '(none)'}`, async () => {
        const selectedNames = pes.map(planDisplayName);
        for (const expectedPlan of testCase.expectedPlans) {
          const found = selectedNames.some((name) => name.includes(expectedPlan));
          expect(found, `Expected PE set for ${testCase.uid} to include "${expectedPlan}". Got: ${JSON.stringify(selectedNames)}`).toBe(true);
        }
      });

      await test.step(`Assert the dropped plan(s) are excluded: ${testCase.droppedPlans.join(', ') || '(none)'}`, async () => {
        const selectedNames = pes.map(planDisplayName);
        const droppedNames = dropped.flatMap((d) => d.planDescriptions);
        for (const droppedPlan of testCase.droppedPlans) {
          const stillSelected = selectedNames.some((name) => name.includes(droppedPlan));
          expect(stillSelected, `Expected PE set for ${testCase.uid} to NOT include dropped plan "${droppedPlan}". Got: ${JSON.stringify(selectedNames)}`).toBe(false);

          const wasDropped = droppedNames.some((name) => name.includes(droppedPlan));
          expect(wasDropped, `Expected "${droppedPlan}" to be recorded as dropped for ${testCase.uid}. Dropped: ${JSON.stringify(droppedNames)}`).toBe(true);
        }
      });

      await test.step(`Assert exactly ${testCase.expectedPlans.length} PE(s) were selected`, async () => {
        expect(pes.length, `Expected exactly ${testCase.expectedPlans.length} PE(s) for ${testCase.uid}, got: ${JSON.stringify(pes.map(planDisplayName))}`).toBe(
          testCase.expectedPlans.length
        );
      });

      if (testCase.expectedStatus) {
        await test.step(`Assert PE status is "${testCase.expectedStatus}"`, async () => {
          const actualStatus = pes[0]?.registrationStatusLabel;
          expect(actualStatus, `Expected ${testCase.uid}'s PE status to be "${testCase.expectedStatus}"`).toBe(testCase.expectedStatus);
        });
      }
    });
  }
});
