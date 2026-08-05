import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';

import { PE_SELECTION_CASES } from '../../utils/BupexHelpers/peSelectionCases';
import { loadStudentPayload, buildProgramEnrollmentPayload } from '../../utils/BupexHelpers/peSelection';

/**
 * BUPEX sample validation — exact 1:1 reference comparison.
 *
 * This is a stricter, complementary check to pe-selection-rules.spec.ts:
 * instead of checking "does the right plan name appear," this does a full
 * deep-equality comparison of the ENTIRE buildProgramEnrollmentPayload()
 * output against a saved, independently-authored known-correct reference
 * file. This catches things the coarser plan-name check can't — a wrong
 * status code, a missing or extra field, the wrong current-term dates, a
 * dropped plan reappearing — even when the plan names themselves look right.
 *
 * Only runs for cases where a {UID}.reference.json file actually exists
 * next to the {UID}.json sample payload in data/BuPex Data/sample_payloads/
 * — cases without one are skipped with a clear console note rather than
 * silently passing or failing on a missing fixture. Today that's only
 * TST_0000008; this suite scales to however many exist.
 */

const SAMPLE_DIR = path.resolve(__dirname, '../../data/BuPex Data/sample_payloads');

function loadJson(filePath: string): unknown {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

test.describe('BUPEX sample validation — exact reference match', () => {
  for (const testCase of PE_SELECTION_CASES) {
    const samplePath = path.join(SAMPLE_DIR, `${testCase.uid}.json`);
    const referencePath = path.join(SAMPLE_DIR, `${testCase.uid}.reference.json`);

    test(`${testCase.uid} matches its saved reference output exactly`, async () => {
      if (!fs.existsSync(referencePath)) {
        test.skip(true, `No reference file found at ${referencePath}`);
        return;
      }

      const { payload, asOfDate } = await test.step('Load the sample payload and its as-of date', async () => {
        return loadStudentPayload(samplePath);
      });

      const expected = await test.step('Load the independently authored reference output', async () => {
        return loadJson(referencePath);
      });

      const actual = await test.step('Build the full EDA landing-view payload (current term + program enrollments + plans)', async () => {
        const built = buildProgramEnrollmentPayload(payload, asOfDate);
        console.log(`${testCase.uid} built payload:`, JSON.stringify(built, null, 2));
        return built;
      });

      await test.step('Assert the built payload deep-equals the saved reference', async () => {
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
          console.error(`Mismatch for ${testCase.uid}:`);
          console.error('Expected:', JSON.stringify(expected, null, 2));
          console.error('Actual:  ', JSON.stringify(actual, null, 2));
        }
        expect(actual, `${testCase.uid}'s output did not exactly match the saved reference`).toEqual(expected);
      });
    });
  }
});
