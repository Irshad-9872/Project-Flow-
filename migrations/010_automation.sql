ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS definition jsonb;
ALTER TABLE automation_rules ADD COLUMN IF NOT EXISTS owner_id integer REFERENCES auth_users(id);
CREATE TABLE IF NOT EXISTS automation_executions(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,rule_id integer REFERENCES automation_rules(id) ON DELETE SET NULL,issue_id text REFERENCES issues(id) ON DELETE SET NULL,project_id varchar(8) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,event text NOT NULL,status text NOT NULL CHECK(status IN ('succeeded','failed')),error text,created_at timestamptz NOT NULL DEFAULT now());
UPDATE automation_rules r SET owner_id=(SELECT id FROM auth_users u WHERE u.organization_id=r.organization_id AND u.role='admin' AND u.active ORDER BY u.id LIMIT 1) WHERE owner_id IS NULL;
