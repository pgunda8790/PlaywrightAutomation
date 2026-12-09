import { test } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';
import axios from 'axios';

test('compare sharing-restricted vs unrestricted Person Account count', async () => {
  const accessToken = await getSFAccessToken();
  const headers = { Authorization: `Bearer ${accessToken}` };

  // Anonymous Apex runs "without sharing" by default, so this count bypasses
  // record-level sharing rules entirely - a true org-wide count, unlike a
  // plain REST query which is filtered by whatever the running user can see.
  const apex = `
    Integer c = Database.countQuery('SELECT COUNT() FROM Account WHERE IsPersonAccount = true');
    throw new System.DmlException('COUNT_RESULT=' + c);
  `;

  const url = `${process.env.orgURL}/services/data/v60.0/tooling/executeAnonymous/?anonymousBody=${encodeURIComponent(apex)}`;
  const res = await axios.get(url, { headers });
  console.log('EXECUTE ANONYMOUS RESULT:', JSON.stringify(res.data, null, 2));

  // Also check what permission set / profile this integration user actually has
  const whoAmIQuery = `SELECT Id, Username, Profile.Name, Profile.PermissionsViewAllData FROM User WHERE Username = '${process.env.SF_SPTEST_USERNAME}'`;
  const whoUrl = `${process.env.orgURL}/services/data/v60.0/query/?q=${encodeURIComponent(whoAmIQuery)}`;
  const whoRes = await axios.get(whoUrl, { headers }).catch(e => ({ data: { error: e.response?.data } }));
  console.log('RUNNING USER INFO:', JSON.stringify(whoRes.data, null, 2));
});
