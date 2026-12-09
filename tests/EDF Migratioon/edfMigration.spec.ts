/*

//Count for Contact

Select id,zBU_Active_User__c from Contact WHERE id<>null and zBU_Active_User__c = TRUE


//Count for person Account

SELECT Id ,Name ,IsPersonAccount,zBU_Active_User__pc FROM Account WHERE IsPersonAccount = true and zBU_Active_User__pc = true

//mandatory field validation

Select Id,name,PersonEmail FROM Account 
where isPersonAccount=TRUE 
AND PersonEmail= NULL

//for contact 
Select Id,name,Email FROM Contact
where zBU_Active_User__c = true
AND Email= NULL


*/
