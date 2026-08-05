import { test, expect } from '@playwright/test';

import {
  selectProgramEnrollments,
  planDisplayName,
  type StudentPayload,
  type CdmDegreeProgram,
} from '../../utils/BupexHelpers/peSelection';
import { isValidEnrollmentIdFormat } from '../../utils/BupexHelpers/validation';

/**
 * Corner-case coverage for the Step 1 PE-selection rules (pe_selection_rules.md
 * + utils/SKILL.md) that the 9 validated worked cases don't individually
 * exercise on their own. Each test builds a minimal synthetic CS/CDM payload
 * inline so the rule under test is obvious from the test body alone.
 */

const ASOF = new Date('2026-07-01');
const CURRENT_TERM = { term: '2262', termBeginDate: '2026-05-19', termEndDate: '2026-08-28' };

function degreeProgramRow(overrides: Partial<CdmDegreeProgram> & Pick<CdmDegreeProgram, 'program' | 'registrationStatus'>): CdmDegreeProgram {
  return {
    type: { code: 'STDNT', description: 'Student' },
    action: { code: 'MATR', description: 'Matriculation' },
    academicPlan: [{ plan: { code: 'GENPLAN', description: 'General Plan' }, type: { code: 'MAJ', description: 'Major' }, planSequence: 1, transcriptDescription: 'General Plan' }],
    academicGroup: { code: 'CAS', description: 'College of Arts & Sciences' },
    effectiveDate: '2023-09-01',
    academicCareer: { code: 'UGRD' },
    effectiveSequence: 1,
    programCareerNumber: 0,
    isCurrentAcademicProgram: 'Y',
    ...overrides,
  };
}

function payloadWithRows(rows: CdmDegreeProgram[], personid = 'TST_EDGE'): StudentPayload {
  return {
    personid,
    studentInfo: {
      studentSemester: [{ studentSemesterInfo: { careerNumber: 0, academicTerm: CURRENT_TERM, academicCareer: { code: 'UGRD', description: 'Undergraduate' }, degreeProgram: rows } }],
      admissionHistory: [],
    },
  };
}

test.describe('PE selection — corner cases', () => {
  test('a do-not-pickup status (CN/DC/DM/SP/DE) produces no PE for that partition', async () => {
    const payload = await test.step('Build a payload whose only partition is status DC (Discontinued)', async () =>
      payloadWithRows([degreeProgramRow({ program: { code: 'UENG', description: 'Engineering' }, registrationStatus: { code: 'DC', description: 'Discontinued' } })])
    );

    const { pes, dropped } = await test.step('Run PE selection', async () => selectProgramEnrollments(payload, ASOF));

    await test.step('Assert no PE was emitted, and the drop reason cites the do-not-pickup status', async () => {
      expect(pes.length, 'A discontinued (DC) partition must not produce a PE').toBe(0);
      expect(dropped.length).toBe(1);
      expect(dropped[0].reason).toContain('do-not-pickup status "DC"');
    });
  });

  for (const leaveCode of ['LA', 'LV']) {
    test(`registrationStatus "${leaveCode}" (Leave of Absence) is treated as pickup-eligible`, async () => {
      const payload = await test.step(`Build a payload with a single ${leaveCode} row`, async () =>
        payloadWithRows([degreeProgramRow({ program: { code: 'UCAS', description: 'College of Arts & Sciences' }, registrationStatus: { code: leaveCode, description: 'Leave of Absence' } })])
      );

      const { pes } = await test.step('Run PE selection', async () => selectProgramEnrollments(payload, ASOF));

      await test.step(`Assert a PE is still produced while on ${leaveCode}`, async () => {
        expect(pes.length, `${leaveCode} should be pickup-eligible per the {AC, LV/LA} filter`).toBe(1);
        expect(pes[0].registrationStatusCode).toBe(leaveCode);
      });
    });
  }

  test('a Completed Program (CM) outside the 3-term window is not picked up', async () => {
    const payload = await test.step('Build a payload whose CM row completed 5 terms before the current term', async () =>
      payloadWithRows([
        degreeProgramRow({
          program: { code: 'GSSW', description: 'School of Social Work' },
          registrationStatus: { code: 'CM', description: 'Completed Program' },
          expectedGradTerm: { code: '2242', description: 'Spring 2025' }, // ~5 terms before Summer 2026
        }),
      ])
    );

    const { pes, dropped } = await test.step('Run PE selection', async () => selectProgramEnrollments(payload, ASOF));

    await test.step('Assert the stale completed program is dropped, not emitted as a PE', async () => {
      expect(pes.length, 'A CM row completed more than 3 terms ago must not be picked up').toBe(0);
      expect(dropped[0].reason).toContain('outside the 3-term pickup window');
    });
  });

  test('a Completed Program (CM) within the 3-term window IS picked up with the Completed Program status', async () => {
    const payload = await test.step('Build a payload whose CM row completed 1 term before the current term', async () =>
      payloadWithRows([
        degreeProgramRow({
          program: { code: 'GSSW', description: 'School of Social Work' },
          registrationStatus: { code: 'CM', description: 'Completed Program' },
          expectedGradTerm: { code: '2252', description: 'Spring 2026' }, // 1 term before the current Summer 2026 term
        }),
      ])
    );

    const { pes } = await test.step('Run PE selection', async () => selectProgramEnrollments(payload, ASOF));

    await test.step('Assert the PE is emitted with source "completed-program" and the Completed Program label', async () => {
      expect(pes.length).toBe(1);
      expect(pes[0].source).toBe('completed-program');
      expect(pes[0].registrationStatusLabel).toBe('Completed Program');
    });
  });

  test('an eligible partition and a do-not-pickup partition for the same student are evaluated independently (rule 2c)', async () => {
    const payload = await test.step('Build a payload with one AC partition (career# 0) and one SP partition (career# 1)', async () =>
      payloadWithRows([
        degreeProgramRow({ program: { code: 'UBUS', description: 'Business Administration' }, registrationStatus: { code: 'AC', description: 'Active in Program' }, programCareerNumber: 0 }),
        degreeProgramRow({ program: { code: 'UENG', description: 'Engineering' }, registrationStatus: { code: 'SP', description: 'Suspended' }, programCareerNumber: 1 }),
      ])
    );

    const { pes, dropped } = await test.step('Run PE selection', async () => selectProgramEnrollments(payload, ASOF));

    await test.step('Assert exactly one PE (from the AC partition) and one drop (the suspended partition)', async () => {
      expect(pes.length, 'The AC partition must still produce a PE despite the sibling suspension').toBe(1);
      expect(pes[0].programCode).toBe('UBUS');
      expect(dropped.length).toBe(1);
      expect(dropped[0].programCode).toBe('UENG');
      expect(dropped[0].reason).toContain('do-not-pickup status "SP"');
    });
  });

  test('a future-dated row is ignored until its effective date arrives (no PE, no drop yet)', async () => {
    const payload = await test.step('Build a payload whose only row is effective a year after the as-of date', async () =>
      payloadWithRows([
        degreeProgramRow({ program: { code: 'UCAS', description: 'College of Arts & Sciences' }, registrationStatus: { code: 'AC', description: 'Active in Program' }, effectiveDate: '2027-09-01' }),
      ])
    );

    const { pes, dropped } = await test.step('Run PE selection', async () => selectProgramEnrollments(payload, ASOF));

    await test.step('Assert the future-dated row produces neither a PE nor a drop', async () => {
      expect(pes.length).toBe(0);
      expect(dropped.length, 'A not-yet-effective row is neither picked up nor dropped — it simply has not started').toBe(0);
    });
  });

  test('supersession picks the latest EFFDT/EFFSEQ row even when isCurrentAcademicProgram disagrees, and logs a data-quality note', async () => {
    const payload = await test.step('Build a chain where the latest-dated row has isCurrentAcademicProgram=N', async () =>
      payloadWithRows([
        degreeProgramRow({ program: { code: 'UUNI', description: 'Undeclared' }, registrationStatus: { code: 'AC', description: 'Active in Program' }, effectiveDate: '2022-09-01', isCurrentAcademicProgram: 'Y' }),
        degreeProgramRow({ program: { code: 'UBUS', description: 'Business Administration' }, registrationStatus: { code: 'AC', description: 'Active in Program' }, effectiveDate: '2023-09-01', isCurrentAcademicProgram: 'N' }),
      ])
    );

    const { pes, dataQualityNotes } = await test.step('Run PE selection', async () => selectProgramEnrollments(payload, ASOF));

    await test.step('Assert EFFDT/EFFSEQ wins (rule 2) and a data-quality note is recorded', async () => {
      expect(pes.length).toBe(1);
      expect(pes[0].programCode, 'The later effective-dated row must win regardless of the isCurrentAcademicProgram flag').toBe('UBUS');
      expect(dataQualityNotes.some((n) => n.includes('isCurrentAcademicProgram=N'))).toBe(true);
    });
  });

  test('every emitted PE\'s external ID follows the {emplid}_{plancode} convention', async () => {
    const payload = await test.step('Build a payload with a major + minor on the same current row', async () =>
      payloadWithRows(
        [
          degreeProgramRow({
            program: { code: 'UENG', description: 'Engineering' },
            registrationStatus: { code: 'AC', description: 'Active in Program' },
            academicPlan: [
              { plan: { code: 'BME', description: 'Biomedical Engineering' }, type: { code: 'MAJ', description: 'Major' }, planSequence: 1, transcriptDescription: 'Biomedical Engineering' },
              { plan: { code: 'IE', description: 'I&E' }, type: { code: 'MIN', description: 'Minor' }, planSequence: 1, transcriptDescription: 'I&E Minor' },
            ],
          }),
        ],
        'TST_EXTID'
      )
    );

    const { pes } = await test.step('Run PE selection', async () => selectProgramEnrollments(payload, ASOF));

    await test.step('Assert both PEs\' externalId matches {emplid}_{plancode}', async () => {
      expect(pes.map((pe) => planDisplayName(pe))).toEqual(['Biomedical Engineering', 'I&E']);
      for (const pe of pes) {
        expect(isValidEnrollmentIdFormat(pe.externalId, 'TST_EXTID', pe.planCode)).toBe(true);
      }
    });
  });
});
