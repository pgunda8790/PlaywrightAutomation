// Ported from data/BuPex Data/value_maps.md — Program Enrollment tab.

export const REGISTRATION_STATUS_LABELS: Record<string, string> = {
  AC: 'Active in Program',
  AD: 'Admitted',
  AP: 'Applicant',
  CN: 'Cancelled',
  CM: 'Completed Program',
  DC: 'Discontinued',
  DE: 'Deceased',
  LA: 'Leave of Absence',
  LV: 'Leave of Absence', // seen interchangeably with LA in some CDM payloads
  PM: 'Prematriculant',
  WT: 'Waitlisted',
  SP: 'Suspended',
  DM: 'Dismissed',
};

export const PROGRAM_TYPE_LABELS: Record<string, string> = {
  MAJ: 'Major',
  MIN: 'Minor',
};

/** Eligible to be selected as a partition's "current row" (pe_selection_rules.md rule 2). */
export const ELIGIBLE_CURRENT_STATUSES = new Set(['AC', 'LA', 'LV']);

/** Must not be picked up; any existing PE for the partition should be retired (rule 2c). */
export const DO_NOT_PICKUP_STATUSES = new Set(['CN', 'DC', 'DM', 'SP', 'DE']);
