export interface PeSelectionCase {
  uid: string;
  shape: string;
  expectedPlans: string[];
  droppedPlans: string[];
  expectedStatus?: string; // only set for cases asserting a specific PE status (e.g. Completed Program)
}

/**
 * The 9 validated worked cases from references/pe_selection_rules.md.
 * Synthetic TST_ identities — no real student data.
 */
export const PE_SELECTION_CASES: PeSelectionCase[] = [
  {
    uid: 'TST_0000001',
    shape: 'plan/program change + major/minor',
    expectedPlans: ['PR BS', 'I&E'],
    droppedPlans: ['Advertising', 'Undeclared'],
  },
  {
    uid: 'TST_0000002',
    shape: 'major change via PRGC',
    expectedPlans: ['Film & TV'],
    droppedPlans: ['Media Science'],
  },
  {
    uid: 'TST_0000003',
    shape: 'within-program double major',
    expectedPlans: ['CS', 'Economics'],
    droppedPlans: [],
  },
  {
    uid: 'TST_0000004',
    shape: 'same-career dual degree (career# 0/1)',
    expectedPlans: ['MBA', 'MPH'],
    droppedPlans: [],
  },
  {
    uid: 'TST_0000005',
    shape: 'cross-career dual degree, one matriculated-only',
    expectedPlans: ['Law JD', 'PT-MBA'],
    droppedPlans: [],
  },
  {
    uid: 'TST_0000006',
    shape: 'program change (UCAS\u2192UENG) + major/minor',
    expectedPlans: ['Biomedical Engineering', 'I&E'],
    droppedPlans: ['Undeclared BA'],
  },
  {
    uid: 'TST_0000007',
    shape: 'two successive PRGC transfers, all career# 0',
    expectedPlans: ['International Relations BA'],
    droppedPlans: ['Political Science', 'Business Admin'],
  },
  {
    uid: 'TST_0000008',
    shape: 'dual degree, career# 0 (QST) + 1 (CAS)',
    expectedPlans: ['Business Admin BSBA', 'Economics BA'],
    droppedPlans: [],
  },
  {
    uid: 'TST_0000009',
    shape: 'completed program (CM), recent graduate',
    expectedPlans: ['Social Work Online MSW'],
    droppedPlans: [],
    expectedStatus: 'Completed Program',
  },
];
