import { readExcelData } from '../excelReader';

export interface LicenseRule {
  label: string;
  billingCareer: string;
  schoolCollege: string; // '' means "any" for this rule
  academicPlan: string;  // '' means "any" for this rule
  priority: number;      // lower number = higher precedence when multiple rules match
  profileName: string;
}

export interface StudentInput {
  billingCareer: string;
  schoolCollege: string;
  academicPlan: string;
}

export interface RuleEvaluation {
  rule: LicenseRule;
  billingCareerMatch: boolean;
  schoolCollegeMatch: boolean;
  academicPlanMatch: boolean;
  fullyMatched: boolean;
}

export interface StudentEvaluation {
  evaluations: RuleEvaluation[];
  winningRule: LicenseRule | null;
  expectedProfile: string | null;
}

// -----------------------------------------------------------------------
// Rules now live in license-rules.xlsx (same folder), NOT hardcoded here.
// To change a rule, edit the spreadsheet — no code change or deploy needed.
// Sheet must be named "License Rules" with columns:
//   label | billingCareer | schoolCollege | academicPlan | priority | profileName
// Leave schoolCollege / academicPlan blank in a row to mean "any".
// -----------------------------------------------------------------------
// Matches the convention in excelReader.ts: files live in ../data/
const RULES_FILE_NAME = 'license-rules.xlsx'; // TODO: confirm actual filename in data/
const RULES_SHEET_NAME = 'License Rules';     // TODO: confirm actual tab name

function loadRulesFromExcel(): LicenseRule[] {
  // applyEnvFilter=false: this sheet has no execute/Org columns - it's a
  // rules table, not per-environment test data.
  const rawRows = readExcelData(RULES_FILE_NAME, RULES_SHEET_NAME, false) as Record<string, unknown>[];

  const rules: LicenseRule[] = rawRows
    .filter((row) => String(row.label ?? '').trim() !== '')
    .map((row, idx) => {
      const priority = Number(row.priority);
      if (Number.isNaN(priority)) {
        throw new Error(
          `license-rules.xlsx row ${idx + 2}: priority "${row.priority}" is not a number (label: "${row.label}")`,
        );
      }
      return {
        label: String(row.label).trim(),
        billingCareer: String(row.billingCareer ?? '').trim(),
        schoolCollege: String(row.schoolCollege ?? '').trim(),
        academicPlan: String(row.academicPlan ?? '').trim(),
        priority,
        profileName: String(row.profileName ?? '').trim(),
      };
    });

  // Guardrail: duplicate priorities make "lowest priority wins" ambiguous.
  const seenPriorities = new Map<number, string>();
  for (const rule of rules) {
    const existingLabel = seenPriorities.get(rule.priority);
    if (existingLabel) {
      throw new Error(
        `license-rules.xlsx: rules "${existingLabel}" and "${rule.label}" both use priority ${rule.priority}. Priorities must be unique.`,
      );
    }
    seenPriorities.set(rule.priority, rule.label);
  }

  return rules;
}

export const LICENSE_RULES: LicenseRule[] = loadRulesFromExcel();

/**
 * Evaluates a student against every rule, applying the same logic as the
 * Excel workbook: a rule matches if Billing Career matches exactly AND
 * (School/College is blank on the rule OR matches) AND (Academic Plan is
 * blank on the rule OR matches). If multiple rules match, the one with the
 * LOWEST priority number wins.
 *
 * A student's Academic Plan can be a comma-separated list (e.g.
 * "M10487, M11051") when they have multiple plans. A rule matches if its
 * academicPlan value is blank (any) OR appears ANYWHERE in that
 * comma-separated list - not just as an exact full-string match. Same
 * treatment for School/College, since that field can also come back as a
 * comma-separated list (e.g. "CAS, UGRD").
 */
function splitMultiValue(value: string): string[] {
  return value
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v !== '');
}

export function evaluateStudent(student: StudentInput): StudentEvaluation {
  const studentAcademicPlans = splitMultiValue(student.academicPlan);
  const studentSchoolColleges = splitMultiValue(student.schoolCollege);

  const evaluations: RuleEvaluation[] = LICENSE_RULES.map((rule) => {
    const billingCareerMatch = rule.billingCareer === student.billingCareer;
    const schoolCollegeMatch = rule.schoolCollege === '' || studentSchoolColleges.includes(rule.schoolCollege);
    const academicPlanMatch = rule.academicPlan === '' || studentAcademicPlans.includes(rule.academicPlan);
    return {
      rule,
      billingCareerMatch,
      schoolCollegeMatch,
      academicPlanMatch,
      fullyMatched: billingCareerMatch && schoolCollegeMatch && academicPlanMatch,
    };
  });

  const matched = evaluations.filter((ev) => ev.fullyMatched);
  const winningRule =
    matched.length === 0
      ? null
      : matched.reduce((best, current) => (current.rule.priority < best.rule.priority ? current : best)).rule;

  return {
    evaluations,
    winningRule,
    expectedProfile: winningRule?.profileName ?? null,
  };
}

/**
 * Finds the expected Profile for a student. See evaluateStudent for the
 * matching rules.
 */
export function getExpectedProfile(student: StudentInput): string | null {
  return evaluateStudent(student).expectedProfile;
}