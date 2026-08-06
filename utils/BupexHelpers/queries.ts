import { Rec } from './sfClient';

// ---------------------------------------------------------------------------
// Reconciled against: crosswalk.csv, edf_model.md, migration_soql.md, SETUP.md
// ---------------------------------------------------------------------------

export const RECORD_LIMIT = 1000;

/**
 * PE-level join key. Confirmed via migration_soql.md's actual extraction
 * query + SKILL.md's stated dedup convention: zBU_PE_External_ID__c /
 * zBU_Enrollment_Id__c = {emplid}_{plancode}.
 *
 * NOTE: crosswalk.csv's own "Name" row is a DIFFERENT field
 * (hed__Program_Enrollment__c.Name) — not the same as
 * zBU_PE_External_ID__c. migration_soql.md's query confirms
 * zBU_PE_External_ID__c is the one actually used for matching.
 */
export const SOURCE_KEY_FIELD = 'zBU_PE_External_ID__c'; // hed__Program_Enrollment__c
export const TARGET_KEY_FIELD = 'zBU_Enrollment_Id__c';  // LearnerProgram

/**
 * 🚩 UNRESOLVED — flag before relying on BUID-scoped queries.
 * crosswalk.csv says: Contact.zBU_BUID__c -> Account.zBU_BUID__c (no suffix)
 * migration_soql.md's actual query uses: Account.zBU_BUID__pc
 * SETUP.md's default env var also says: zBU_BUID__pc
 * Treating migration_soql.md + SETUP.md as authoritative (2 vs 1), but this
 * should be confirmed with whoever owns crosswalk.csv, since one of the
 * two documents is stale.
 */
export const EDA_BUID_FIELD = 'zBU_BUID__c';   // Contact
export const EDF_BUID_FIELD = 'zBU_BUID__pc';  // Account

export const REQUIRED_SOURCE_FIELDS = [
  'zBU_PE_External_ID__c',
  'hed__Contact__c',
  'zBU_Academic_Program_Code__c',
  'zBU_ProgramStatus__c',
];

/**
 * Target fields compared against transformSourceToExpected()'s output.
 * Scoped to fields confirmed directly on LearnerProgram by
 * migration_soql.md's real query, plus the 4 Contact-sourced fields below
 * (pulled via a hed__Contact__r.<field> join — crosswalk.csv rows 47/49/53/54
 * confirm these come from Contact, not the PE record itself).
 *
 * STILL OUT OF SCOPE (flagged, not silently guessed):
 * - AcademicTermEnrollment fields (EnrollmentDate, EnrollmentStatus,
 *   StudyYearClassification) and LearningProgramPlan fields (zBU_type__c,
 *   zBU_Additional_Program_of_Study__c, Name/zBU_External_ID__c) — no
 *   extraction query for either object appears in migration_soql.md, and
 *   the FK from LearnerProgram to AcademicTermEnrollment isn't documented
 *   anywhere, so a query can't be safely constructed without confirming
 *   that relationship first.
 */
export const COMPARISON_FIELDS = [
  'LearnerContactId',
  'LearningProgramPlanId',
  'zBU_Admit_Type__c',
  'zBU_Student_Type__c',
  'zBU_Academic_Program_Code__c',
  'Status',
  'zBU_Program_Action__c',
  'zBU_Effective_Date__c',
  'zBU_Admit_Term__c',
  'LearnerAccountId',
  'zBU_Primary_Academic_Program__c',
  'zBU_Expected_Graduation_Term__c',
  'zBU_Withdrawal_Date__c',
  'zBU_Degree_Conferral_Date__c',
];

/**
 * Program Status codes that are NOT eligible to be picked up as a current
 * row (per value_maps.md's Program Action notes + pe_selection_rules.md).
 * A PE tied to one of these should have been retired/deactivated, not
 * created fresh — useful for the exception-list style bulk check.
 */
export const DO_NOT_PICKUP_STATUS_CODES = ['CN', 'DC', 'DM', 'SP', 'DE'];

/** LA is sometimes represented as LV in raw CDM payloads — treat as equivalent. */
export const LEAVE_OF_ABSENCE_CODES = ['LA', 'LV'];

// Source query — matches migration_soql.md's "Program Enrollments" query field
// list, plus a hed__Contact__r join for the 4 Contact-sourced LearnerProgram
// fields (crosswalk.csv rows 47/49/53/54: Primary_Academic_Program__c,
// zBU_Expected_Graduation_Term__c, zBU_Withdrawal_Date__c,
// zBU_Degree_Conferral_Date__c all live on Contact, not the PE record).
export const SOURCE_QUERY = `
  SELECT Id, Name, hed__Contact__c, hed__Account__c, zBU_SchoolCollege__c,
         zBU_Academic_Program_Code__c, zBU_Student_Type__c, zBU_ProgramStatus__c,
         zBU_ProgramAction__c, zBU_Program_Type__c, zBU_Effective_Date__c,
         zBU_Admit_Term__c, zBU_Admit_Type__c, zBU_Mutual_Accept_Date__c,
         hed__Enrollment_Status__c, hed__Class_Standing__c,
         zBU_Additional_Program_of_Study__c, zBU_PE_External_ID__c,
         hed__Contact__r.Primary_Academic_Program__c,
         hed__Contact__r.zBU_Expected_Graduation_Term__c,
         hed__Contact__r.zBU_Withdrawal_Date__c,
         hed__Contact__r.zBU_Degree_Conferral_Date__c
  FROM hed__Program_Enrollment__c
  WHERE zBU_PE_External_ID__c != null
  LIMIT ${RECORD_LIMIT}
`;

// Target query — matches migration_soql.md's "LearnerProgram for an Account" field list.
export const TARGET_QUERY = `
  SELECT Id, Name, LearnerContactId, LearningProgramPlanId, LearnerAccountId,
         Status, zBU_Admit_Type__c, zBU_Student_Type__c, zBU_Academic_Program_Code__c,
         zBU_Program_Action__c, zBU_Effective_Date__c, zBU_Admit_Term__c,
         zBU_Primary_Academic_Program__c, zBU_Expected_Graduation_Term__c,
         zBU_Withdrawal_Date__c, zBU_Degree_Conferral_Date__c, zBU_Enrollment_Id__c
  FROM LearnerProgram
  WHERE zBU_Enrollment_Id__c != null
  LIMIT ${RECORD_LIMIT}
`;

/**
 * Maps a raw source (EDA) record's fields onto the target (EDF
 * LearnerProgram) field names, per crosswalk.csv + migration_soql.md.
 * Direct lift-and-shift — no value translation needed (value_maps.md is
 * for display labels only; the underlying migrated value stays the raw code).
 *
 * The 4 zBU_Primary_Academic_Program__c / zBU_Expected_Graduation_Term__c /
 * zBU_Withdrawal_Date__c / zBU_Degree_Conferral_Date__c fields come off the
 * joined hed__Contact__r relationship (see SOURCE_QUERY), which the
 * Salesforce REST query API nests as an object rather than a flat key.
 */
export function transformSourceToExpected(source: Rec): Rec {
  const contact = (source['hed__Contact__r'] as Rec) ?? {};

  return {
    LearnerContactId: source['hed__Contact__c'],
    LearningProgramPlanId: source['hed__Account__c'],
    zBU_Admit_Type__c: source['zBU_Admit_Type__c'],
    zBU_Student_Type__c: source['zBU_Student_Type__c'],
    zBU_Academic_Program_Code__c: source['zBU_Academic_Program_Code__c'],
    Status: source['zBU_ProgramStatus__c'],
    zBU_Program_Action__c: source['zBU_ProgramAction__c'],
    zBU_Effective_Date__c: source['zBU_Effective_Date__c'],
    zBU_Admit_Term__c: source['zBU_Admit_Term__c'],
    LearnerAccountId: source['zBU_SchoolCollege__c'],
    zBU_Primary_Academic_Program__c: contact['Primary_Academic_Program__c'],
    zBU_Expected_Graduation_Term__c: contact['zBU_Expected_Graduation_Term__c'],
    zBU_Withdrawal_Date__c: contact['zBU_Withdrawal_Date__c'],
    zBU_Degree_Conferral_Date__c: contact['zBU_Degree_Conferral_Date__c'],
  };
}
