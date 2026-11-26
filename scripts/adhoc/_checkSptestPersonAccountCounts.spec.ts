import { test } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';
import { runSOQL } from '../../utils/apiHelper';

// Read-only investigation: counts total vs. active Person Accounts in the
// current org (TEST_ENV). "Active" = zBU_Active_User__pc = true, the same
// filter used in Licensevalidation.spec.ts. Does NOT modify anything.
test('count Person Accounts (total vs active) in the current org', async () => {
  const accessToken = await getSFAccessToken();

  // Aggregate query with an alias (rather than bare COUNT()) so the count
  // comes back inside response.data.records, which is all runSOQL exposes
  // (a bare "SELECT COUNT()" returns records: [] with the count only in
  // the discarded totalSize field).
  const [totalResult, activeResult] = await Promise.all([
    runSOQL(`SELECT COUNT(Id) total FROM Account WHERE IsPersonAccount = true`, accessToken),
    runSOQL(`SELECT COUNT(Id) total FROM Account WHERE IsPersonAccount = true AND zBU_Active_User__pc = true`, accessToken),
  ]);

  console.log(`TEST_ENV=${process.env.TARGET_ENV}`);
  console.log(`Total Person Accounts: ${totalResult[0]?.total}`);
  console.log(`Active Person Accounts (zBU_Active_User__pc = true): ${activeResult[0]?.total}`);
});
