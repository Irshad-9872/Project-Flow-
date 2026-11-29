ALTER TABLE members ADD COLUMN IF NOT EXISTS department text CHECK(department IN ('SAP','AI','HR','SALES','SFDC'));
ALTER TABLE members ADD COLUMN IF NOT EXISTS designation text CHECK(designation IN ('Manager','VP','HR','TL','Developer'));
ALTER TABLE members ADD COLUMN IF NOT EXISTS reports_to integer REFERENCES members(id);
CREATE INDEX IF NOT EXISTS member_reports_to ON members(reports_to);
