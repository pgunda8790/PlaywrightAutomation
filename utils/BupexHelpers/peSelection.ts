import fs from 'fs';

import {
  ELIGIBLE_CURRENT_STATUSES,
  DO_NOT_PICKUP_STATUSES,
  REGISTRATION_STATUS_LABELS,
  PROGRAM_TYPE_LABELS,
} from './valueMaps';

/**
 * Deterministic port of utils/SKILL.md "Step 1 — Determine the correct PE
 * set" (see data/BuPex Data/pe_selection_rules.md for the full prose rules
 * and the validated case matrix). This replaces the LLM's reasoning with
 * plain TypeScript so PE selection can be asserted in CI without calling
 * Claude at test-run time.
 */

// ---------------------------------------------------------------------------
// Input shape (Campus Solutions / CDM student JSON)
// ---------------------------------------------------------------------------

export interface CdmCodeDescription {
  code: string;
  description: string;
}

export interface CdmPlan {
  plan: { code: string; description: string; descriptionLong?: string };
  type: { code: string; description: string };
  degree?: { code: string; description: string };
  planSequence: number;
  transcriptDescription: string;
}

export interface CdmDegreeProgram {
  type: CdmCodeDescription;
  action: CdmCodeDescription;
  program: { code: string; description: string };
  admitTerm?: string;
  admitTermDescription?: string;
  academicPlan: CdmPlan[];
  academicGroup: { code: string; description: string };
  effectiveDate: string;
  academicCareer: { code: string };
  expectedGradTerm?: { code: string; description: string };
  completionTerm?: { code: string; description: string };
  effectiveSequence: number;
  registrationStatus: CdmCodeDescription;
  programCareerNumber: number;
  isCurrentAcademicProgram: 'Y' | 'N';
  graduationDate?: string;
}

export interface CdmStudentSemesterInfo {
  careerNumber: number;
  academicTerm: { term: string; termBeginDate: string; termEndDate: string };
  academicCareer: CdmCodeDescription;
  degreeProgram: CdmDegreeProgram[];
}

export interface CdmApplicationProgram {
  action: string;
  status: string;
  admitTerm: string;
  admitTermDescription?: string;
  academicGroup: string;
  effectiveDate: string;
  academicProgram: string;
  effectiveSequence: number;
  statusDescription: string;
  academicProgramDescription: string;
}

export interface CdmAdmissionHistory {
  careerNumber: number;
  academicCareer: string;
  applicationPrograms: CdmApplicationProgram[];
}

export interface StudentPayload {
  personid: string;
  studentInfo: {
    studentSemester: { studentSemesterInfo: CdmStudentSemesterInfo }[];
    admissionHistory?: CdmAdmissionHistory[];
  };
}

// ---------------------------------------------------------------------------
// Output shape
// ---------------------------------------------------------------------------

export interface ProgramEnrollmentPE {
  emplid: string;
  academicCareerCode: string;
  programCareerNumber: number;
  programCode: string;
  programDescription: string;
  academicGroupCode: string;
  academicGroupDescription: string;
  registrationStatusCode: string;
  registrationStatusLabel: string;
  effectiveDate?: string;
  admitTerm?: string;
  admitTermDescription?: string;
  expectedGradTerm?: string;
  expectedGradTermDescription?: string;
  graduationDate?: string;
  planCode: string | null;
  planDescription: string | null;
  degreeCode: string | null;
  planType: 'Major' | 'Minor' | null;
  transcriptDescription: string | null;
  externalId: string;
  source: 'term-activated' | 'completed-program' | 'future-matriculated';
}

export interface DroppedProgram {
  programCode: string;
  programDescription: string;
  planDescriptions: string[];
  reason: string;
}

export interface CurrentTerm {
  term: string;
  termBeginDate: string;
  termEndDate: string;
}

export interface SelectionResult {
  pes: ProgramEnrollmentPE[];
  dropped: DroppedProgram[];
  dataQualityNotes: string[];
  currentTerm: CurrentTerm | null;
}

// ---------------------------------------------------------------------------
// Term-ordinal helpers
//
// FLAG: none of the reference docs (edf_model.md / value_maps.md /
// migration_soql.md) document the arithmetic behind BU's numeric term codes
// (e.g. "2262"), so rule 2b's "within the last 3 terms" check is implemented
// against a season+year ordinal parsed from the human-readable term
// *description* ("Fall 2019", "Spring 2027") instead of the opaque code.
// Confirm against the real FRD/term calendar before relying on this for
// production data.
// ---------------------------------------------------------------------------

const SEASON_INDEX: Record<string, number> = { spring: 0, summer: 1, fall: 2, winter: 3 };

export function termOrdinalFromDescription(description: string | undefined | null): number | null {
  if (!description) return null;
  const match = /^(Spring|Summer|Fall|Winter)\s+(\d{4})$/i.exec(description.trim());
  if (!match) return null;
  return Number(match[2]) * 4 + SEASON_INDEX[match[1].toLowerCase()];
}

export function termOrdinalFromDate(dateStr: string): number {
  const d = new Date(dateStr);
  const month = d.getUTCMonth() + 1;
  const season = month <= 4 ? SEASON_INDEX.spring : month <= 8 ? SEASON_INDEX.summer : SEASON_INDEX.fall;
  return d.getUTCFullYear() * 4 + season;
}

// ---------------------------------------------------------------------------
// Rule 1 — current term selection (per top-level student career)
// ---------------------------------------------------------------------------

function pickCurrentSemesters(
  semesters: { studentSemesterInfo: CdmStudentSemesterInfo }[],
  asOfDate: Date
): CdmStudentSemesterInfo[] {
  const byCareer = new Map<number, CdmStudentSemesterInfo[]>();
  for (const { studentSemesterInfo } of semesters) {
    const list = byCareer.get(studentSemesterInfo.careerNumber) ?? [];
    list.push(studentSemesterInfo);
    byCareer.set(studentSemesterInfo.careerNumber, list);
  }

  const picked: CdmStudentSemesterInfo[] = [];
  for (const infos of byCareer.values()) {
    const inWindow = infos.filter((i) => {
      const begin = new Date(i.academicTerm.termBeginDate);
      const end = new Date(i.academicTerm.termEndDate);
      return begin <= asOfDate && asOfDate <= end;
    });
    if (inWindow.length > 0) {
      picked.push(...inWindow);
      continue;
    }
    // Between terms — fall back to the most recently begun term (rule 1).
    const pastTerms = infos.filter((i) => new Date(i.academicTerm.termBeginDate) <= asOfDate);
    const pool = pastTerms.length > 0 ? pastTerms : infos;
    picked.push(
      pool.reduce((latest, cur) =>
        new Date(cur.academicTerm.termBeginDate) > new Date(latest.academicTerm.termBeginDate) ? cur : latest
      )
    );
  }
  return picked;
}

// ---------------------------------------------------------------------------
// Rules 2 / 2b / 2c — pick the current row within one (career, programCareerNumber) partition
// ---------------------------------------------------------------------------

type PartitionPick =
  | { outcome: 'picked'; row: CdmDegreeProgram; source: 'term-activated' | 'completed-program' }
  | { outcome: 'dropped'; row: CdmDegreeProgram; reason: string }
  | { outcome: 'none' }; // every row in the partition is future-dated

function pickPartitionRow(
  rows: CdmDegreeProgram[],
  asOfDate: Date,
  currentTermOrdinal: number,
  dataQualityNotes: string[]
): PartitionPick {
  const notFuture = rows.filter((r) => new Date(r.effectiveDate) <= asOfDate);
  if (notFuture.length === 0) return { outcome: 'none' };

  const sortDesc = (a: CdmDegreeProgram, b: CdmDegreeProgram) => {
    const dateDiff = new Date(b.effectiveDate).getTime() - new Date(a.effectiveDate).getTime();
    return dateDiff !== 0 ? dateDiff : (b.effectiveSequence ?? 0) - (a.effectiveSequence ?? 0);
  };

  // Rule 2 — latest EFFDT/EFFSEQ among AC/LA/LV rows.
  const eligible = notFuture.filter((r) => ELIGIBLE_CURRENT_STATUSES.has(r.registrationStatus.code));
  if (eligible.length > 0) {
    const picked = [...eligible].sort(sortDesc)[0];
    if (picked.isCurrentAcademicProgram === 'N') {
      dataQualityNotes.push(
        `isCurrentAcademicProgram=N disagrees with the EFFDT/EFFSEQ pick for program ${picked.program.code} ` +
          `(program-career# ${picked.programCareerNumber}); falling back to EFFDT/EFFSEQ per rule 2.`
      );
    }
    return { outcome: 'picked', row: picked, source: 'term-activated' };
  }

  // Rule 2b/2c — no AC/LA/LV row; inspect the partition's overall top row.
  const topRow = [...notFuture].sort(sortDesc)[0];

  if (topRow.registrationStatus.code === 'CM') {
    const completionOrdinal = termOrdinalFromDescription(
      topRow.expectedGradTerm?.description ?? topRow.completionTerm?.description
    );
    const termsAgo = completionOrdinal === null ? null : currentTermOrdinal - completionOrdinal;
    if (termsAgo !== null && termsAgo >= 0 && termsAgo <= 3) {
      return { outcome: 'picked', row: topRow, source: 'completed-program' };
    }
    return { outcome: 'dropped', row: topRow, reason: 'Completed Program outside the 3-term pickup window (rule 2b)' };
  }

  if (DO_NOT_PICKUP_STATUSES.has(topRow.registrationStatus.code)) {
    return { outcome: 'dropped', row: topRow, reason: `do-not-pickup status "${topRow.registrationStatus.code}" (rule 2c)` };
  }

  return { outcome: 'dropped', row: topRow, reason: `no eligible current row (top status "${topRow.registrationStatus.code}")` };
}

function toPE(
  emplid: string,
  row: CdmDegreeProgram,
  plan: CdmPlan,
  source: ProgramEnrollmentPE['source']
): ProgramEnrollmentPE {
  return {
    emplid,
    academicCareerCode: row.academicCareer.code,
    programCareerNumber: row.programCareerNumber,
    programCode: row.program.code,
    programDescription: row.program.description,
    academicGroupCode: row.academicGroup.code,
    academicGroupDescription: row.academicGroup.description,
    registrationStatusCode: row.registrationStatus.code,
    registrationStatusLabel: REGISTRATION_STATUS_LABELS[row.registrationStatus.code] ?? row.registrationStatus.description,
    effectiveDate: row.effectiveDate,
    admitTerm: row.admitTerm,
    admitTermDescription: row.admitTermDescription,
    expectedGradTerm: row.expectedGradTerm?.code,
    expectedGradTermDescription: row.expectedGradTerm?.description,
    graduationDate: row.graduationDate,
    planCode: plan.plan.code,
    planDescription: plan.plan.description,
    degreeCode: plan.degree?.code ?? null,
    planType: (PROGRAM_TYPE_LABELS[plan.type.code] as 'Major' | 'Minor' | undefined) ?? null,
    transcriptDescription: plan.transcriptDescription,
    externalId: `${emplid}_${plan.plan.code}`,
    source,
  };
}

// ---------------------------------------------------------------------------
// Rule 3 — matriculated future-term programs from admissionHistory
// ---------------------------------------------------------------------------

function collectFutureMatriculatedPEs(
  payload: StudentPayload,
  currentTermOrdinal: number,
  programCodesAlreadyInStack: Set<string>
): ProgramEnrollmentPE[] {
  const pes: ProgramEnrollmentPE[] = [];

  for (const admission of payload.studentInfo.admissionHistory ?? []) {
    for (const app of admission.applicationPrograms ?? []) {
      if (app.action !== 'MATR' || app.status !== 'AC') continue;
      if (programCodesAlreadyInStack.has(app.academicProgram)) continue; // already a term-activated partition

      const admitOrdinal = termOrdinalFromDescription(app.admitTermDescription);
      if (admitOrdinal === null || admitOrdinal <= currentTermOrdinal) continue; // past-term/superseded admissions add nothing

      pes.push({
        emplid: payload.personid,
        academicCareerCode: admission.academicCareer,
        programCareerNumber: admission.careerNumber,
        programCode: app.academicProgram,
        programDescription: app.academicProgramDescription,
        academicGroupCode: app.academicGroup,
        academicGroupDescription: app.academicGroup,
        registrationStatusCode: app.status,
        registrationStatusLabel: REGISTRATION_STATUS_LABELS[app.status] ?? app.statusDescription,
        effectiveDate: app.effectiveDate,
        admitTerm: app.admitTerm,
        admitTermDescription: app.admitTermDescription,
        planCode: null,
        planDescription: null,
        degreeCode: null,
        planType: null,
        transcriptDescription: null,
        externalId: `${payload.personid}_${app.academicProgram}`,
        source: 'future-matriculated',
      });
    }
  }
  return pes;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function selectProgramEnrollments(payload: StudentPayload, asOfDate: Date = new Date()): SelectionResult {
  const pickedSemesters = pickCurrentSemesters(payload.studentInfo.studentSemester, asOfDate);
  const currentTerm: CurrentTerm | null = pickedSemesters[0]
    ? { ...pickedSemesters[0].academicTerm }
    : null;
  const currentTermOrdinal = currentTerm ? termOrdinalFromDate(currentTerm.termBeginDate) : termOrdinalFromDate(asOfDate.toISOString());

  const allRows = pickedSemesters.flatMap((s) => s.degreeProgram);
  const partitions = new Map<string, CdmDegreeProgram[]>();
  for (const row of allRows) {
    const key = `${row.academicCareer.code}::${row.programCareerNumber}`;
    const list = partitions.get(key) ?? [];
    list.push(row);
    partitions.set(key, list);
  }

  const pes: ProgramEnrollmentPE[] = [];
  const dropped: DroppedProgram[] = [];
  const dataQualityNotes: string[] = [];

  for (const rows of partitions.values()) {
    const pick = pickPartitionRow(rows, asOfDate, currentTermOrdinal, dataQualityNotes);
    if (pick.outcome === 'none') continue; // entire partition is future-dated; nothing to do yet

    for (const row of rows) {
      if (row === pick.row) continue;
      dropped.push({
        programCode: row.program.code,
        programDescription: row.program.description,
        planDescriptions: row.academicPlan.map((p) => p.plan.description),
        reason: 'superseded by a later effective-dated row within the same program-career chain (rule 5)',
      });
    }

    if (pick.outcome === 'dropped') {
      dropped.push({
        programCode: pick.row.program.code,
        programDescription: pick.row.program.description,
        planDescriptions: pick.row.academicPlan.map((p) => p.plan.description),
        reason: pick.reason,
      });
      continue;
    }

    for (const plan of pick.row.academicPlan) {
      pes.push(toPE(payload.personid, pick.row, plan, pick.source));
    }
  }

  const programCodesAlreadyInStack = new Set(allRows.map((r) => r.program.code));
  pes.push(...collectFutureMatriculatedPEs(payload, currentTermOrdinal, programCodesAlreadyInStack));

  return { pes, dropped, dataQualityNotes, currentTerm };
}

/** Human-readable label for a PE: "{planDescription} {degreeCode}", or the program name for plan-less (future-matriculated) PEs. */
export function planDisplayName(pe: ProgramEnrollmentPE): string {
  if (!pe.planCode) return pe.programDescription;
  return pe.degreeCode ? `${pe.planDescription} ${pe.degreeCode}` : (pe.planDescription ?? pe.programDescription);
}

/**
 * Renders the flat PE list into the nested "landing view" shape used by
 * data/BuPex Data/sample_payloads/*.reference.json — one entry per
 * (program, program-career-number), each carrying its plans[] array.
 */
export function buildProgramEnrollmentPayload(payload: StudentPayload, asOfDate: Date = new Date()) {
  const { pes, currentTerm } = selectProgramEnrollments(payload, asOfDate);

  const groups = new Map<
    string,
    {
      programCode: string;
      programDescription: string;
      careerNumber: number;
      academicGroup: string;
      registrationStatus: string;
      plans: { planCode: string; planDescription: string; type: string }[];
    }
  >();

  for (const pe of pes) {
    const key = `${pe.programCode}::${pe.programCareerNumber}`;
    if (!groups.has(key)) {
      groups.set(key, {
        programCode: pe.programCode,
        programDescription: pe.programDescription,
        careerNumber: pe.programCareerNumber,
        academicGroup: pe.academicGroupCode,
        registrationStatus: pe.registrationStatusCode,
        plans: [],
      });
    }
    if (pe.planCode) {
      groups.get(key)!.plans.push({
        planCode: pe.planCode,
        planDescription: pe.planDescription!,
        type: pe.planType!,
      });
    }
  }

  return {
    studentId: payload.personid,
    currentTerm,
    programEnrollments: [...groups.values()],
  };
}

// ---------------------------------------------------------------------------
// Fixture loading — data/BuPex Data/sample_payloads/{UID}.json is
// { asOfDate: "YYYY-MM-DD", payload_json: <CS/CDM student JSON> }
// ---------------------------------------------------------------------------

export interface LoadedFixture {
  payload: StudentPayload;
  asOfDate: Date;
}

export function loadStudentPayload(filePath: string): LoadedFixture {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return {
    payload: raw.payload_json as StudentPayload,
    asOfDate: raw.asOfDate ? new Date(raw.asOfDate) : new Date(),
  };
}
