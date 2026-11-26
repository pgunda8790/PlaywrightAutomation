import { test } from '@playwright/test';
import { getSFAccessToken } from '../../utils/sfJwtAuth';
import { describeObject } from '../../utils/apiHelper';

test('describe Contact childRelationships on apstage', async () => {
  const accessToken = await getSFAccessToken();
  const desc = await describeObject('Contact', accessToken);

  const children = (desc.childRelationships as any[])
    .filter(c => c.relationshipName)
    .map(c => ({
      relationshipName: c.relationshipName,
      childSObject: c.childSObject,
      field: c.field,
    }));

  console.log(JSON.stringify(children, null, 2));
});
