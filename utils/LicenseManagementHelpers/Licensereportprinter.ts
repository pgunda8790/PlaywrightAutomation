import { evaluateStudent, StudentInput } from './Licenserules';

export interface ResultRow {
  id: string;
  buid: string;
  name: string;
  billingCareer: string;
  schoolCollege: string;
  academicPlan: string;
  LastModifiedDate: string;
  CreatedDate: string;
  actualProfile: string | null;
  expectedProfile: string | null;
  winningRuleLabel: string | null;
  winningPriority: number | null;
  status: 'MATCH' | 'MISMATCH' | 'NO MATCH FOUND' | 'NO USER FOUND' | 'IGNORED';
  flagReason: string | null;
}

export interface PersonInput extends StudentInput {
  id: string;
  buid: string;
  name: string;
  CreatedDate: string;
  LastModifiedDate: string;
  actualProfile: string | null;
}

/**
 * Evaluates one person against all 10 rules, prints the full per-rule
 * condition breakdown to the console, and returns the computed result row.
 *
 * Evaluation order:
 *   1. IGNORED — BUID, Billing Career, and actual Profile are all
 *      mandatory. If ANY one of the three is missing, the record is
 *      excluded — there's nothing reliable to identify or compare.
 *   2. Everything else is "evaluable": expected Profile is computed from
 *      the rules and compared against the actual Profile to get MATCH,
 *      MISMATCH, or NO MATCH FOUND (a Profile exists, but no rule covers
 *      this Billing Career / School / Plan combination).
 */
export function evaluateAndPrintPerson(person: PersonInput): ResultRow {
  const evaluation = evaluateStudent(person);
  const expectedProfile = evaluation.expectedProfile;
  const actualProfile = person.actualProfile;

  const hasBuid = !!person.buid && person.buid.trim() !== '' && person.buid !== '—';
  const hasBillingCareer = person.billingCareer.trim() !== '';
  const hasActualProfile = actualProfile !== null && actualProfile.trim() !== '';

  let status: ResultRow['status'];
  let flagReason: string | null = null;

  if (!hasBuid || !hasBillingCareer || !hasActualProfile) {
    const missing: string[] = [];
    if (!hasBuid) missing.push('BUID');
    if (!hasBillingCareer) missing.push('Billing Career');
    if (!hasActualProfile) missing.push('Profile');
    status = 'IGNORED';
    flagReason = `Missing: ${missing.join(', ')}`;
  } else if (expectedProfile === null) {
    status = 'NO MATCH FOUND';
    flagReason = 'A Profile is assigned but no rule covers this Billing Career / School / Plan combination';
  } else if (actualProfile!.trim() === expectedProfile.trim()) {
    status = 'MATCH';
  } else {
    status = 'MISMATCH';
  }

  // Full per-rule breakdown is only useful for records that need attention -
  // at large volumes (tens of thousands of records), printing 10+ lines per
  // MATCH would dominate runtime and drown out the records that matter. The
  // Excel report still captures winningRuleLabel/winningPriority for every
  // row regardless of status, so nothing is lost by summarizing matches.
  if (status === 'IGNORED') {
    console.log(`--- ${person.name} (BUID: ${person.buid}) --- Skipped: ${flagReason}`);
  } else if (status === 'MATCH') {
    console.log(`--- ${person.name} (BUID: ${person.buid}) --- MATCH (rule: ${evaluation.winningRule?.label ?? '—'})`);
  } else {
    console.log(`\n--- ${person.name} (BUID: ${person.buid}) ---`);
    console.log(
      `  Billing Career: "${person.billingCareer || '(blank)'}"  School/College: "${person.schoolCollege || '(blank)'}"  Academic Plan: "${person.academicPlan || '(blank)'}"`,
    );
    for (const ev of evaluation.evaluations) {
      const career = ev.billingCareerMatch ? '✓' : '✗';
      const school = ev.schoolCollegeMatch ? '✓' : '✗';
      const plan = ev.academicPlanMatch ? '✓' : '✗';
      const winnerTag =
        evaluation.winningRule === ev.rule ? '  ★ WINNER' : ev.fullyMatched ? '  (matched, not lowest priority)' : '';
      console.log(
        `    [priority ${ev.rule.priority}] ${ev.rule.label.padEnd(24)} career=${career} school=${school} plan=${plan}${winnerTag}`,
      );
    }
    console.log(
      `  => Expected: "${expectedProfile ?? 'NO MATCH FOUND'}"  Actual: "${actualProfile ?? 'NO USER FOUND'}"  Status: ${status}`,
    );
  }

  return {
    id: person.id,
    buid: person.buid,
    name: person.name,
    billingCareer: person.billingCareer,
    schoolCollege: person.schoolCollege,
    academicPlan: person.academicPlan,
    CreatedDate: person.CreatedDate,
    LastModifiedDate: person.LastModifiedDate,
    actualProfile,
    expectedProfile,
    winningRuleLabel: evaluation.winningRule?.label ?? null,
    winningPriority: evaluation.winningRule?.priority ?? null,
    status,
    flagReason,
  };
}

export function printSummary(results: ResultRow[]): void {
  const ignored = results.filter((r) => r.status === 'IGNORED');
  const evaluated = results.filter((r) => r.status !== 'IGNORED');

  const summary = {
    total: results.length,
    ignored: ignored.length,
    evaluated: evaluated.length,
    match: evaluated.filter((r) => r.status === 'MATCH').length,
    mismatch: evaluated.filter((r) => r.status === 'MISMATCH').length,
    noMatchFound: evaluated.filter((r) => r.status === 'NO MATCH FOUND').length,
  };

  console.log('\n=== License Assignment Validation Summary ===');
  console.log(`Total Person records fetched:         ${summary.total}`);
  console.log(`  IGNORED (missing BUID/Career/Profile): ${summary.ignored}`);
  console.log(`  Evaluable (all 3 fields present):     ${summary.evaluated}`);
  console.log('\n--- Results within the evaluable set ---');
  console.log(`  MATCH:           ${summary.match}`);
  console.log(`  MISMATCH:        ${summary.mismatch}`);
  console.log(`  NO MATCH FOUND:  ${summary.noMatchFound}  (Profile assigned, but no rule covers this combination)`);

  const problems = evaluated.filter((r) => r.status !== 'MATCH');
  if (problems.length > 0) {
    console.log('\n=== Records needing attention ===');
    for (const r of problems) {
      console.log(
        `[${r.status}] ${r.name} (BUID: ${r.buid}) | career=${r.billingCareer} school=${r.schoolCollege} plan=${r.academicPlan} | actual="${r.actualProfile ?? '—'}" expected="${r.expectedProfile ?? '—'}"`,
      );
    }
  } else {
    console.log('\nNo mismatches found — every evaluable Person record has the expected Profile.');
  }

  if (ignored.length > 0) {
    console.log('\n=== Questions for the team (excluded — missing BUID / Billing Career / Profile) ===');
    for (const r of ignored) {
      console.log(`- ${r.name} (BUID: ${r.buid || 'MISSING'}): ${r.flagReason}`);
    }
  }
}