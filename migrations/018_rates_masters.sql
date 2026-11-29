CREATE TABLE IF NOT EXISTS master_items(id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,organization_id integer NOT NULL REFERENCES organizations(id),category text NOT NULL CHECK(category IN ('department','designation','status')),value text NOT NULL,sort integer NOT NULL DEFAULT 0,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(organization_id,category,value));
INSERT INTO master_items(organization_id,category,value,sort)
SELECT o.id,v.category,v.value,v.sort FROM organizations o CROSS JOIN (VALUES
 ('department','SAP',1),('department','AI',2),('department','HR',3),('department','SALES',4),('department','SFDC',5),
 ('designation','Manager',1),('designation','VP',2),('designation','HR',3),('designation','TL',4),('designation','Developer',5),
 ('status','Available',1),('status','Allocated',2),('status','On leave',3),('status','Inactive',4)
) AS v(category,value,sort)
ON CONFLICT(organization_id,category,value) DO NOTHING;
ALTER TABLE members ADD COLUMN IF NOT EXISTS status text;
ALTER TABLE members DROP CONSTRAINT IF EXISTS members_department_check;
ALTER TABLE members DROP CONSTRAINT IF EXISTS members_designation_check;
CREATE TABLE IF NOT EXISTS resource_rates(id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,member_id integer NOT NULL REFERENCES members(id) ON DELETE CASCADE,organization_id integer NOT NULL REFERENCES organizations(id),valid_from date,valid_to date,currency text NOT NULL DEFAULT 'USD',rate numeric(12,2) NOT NULL CHECK(rate>=0),type text NOT NULL,status text NOT NULL DEFAULT 'Active',created_at timestamptz NOT NULL DEFAULT now(),CHECK(valid_to IS NULL OR valid_from IS NULL OR valid_to>=valid_from));
CREATE INDEX IF NOT EXISTS resource_rate_member ON resource_rates(member_id);
