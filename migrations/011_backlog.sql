ALTER TABLE issues ADD COLUMN IF NOT EXISTS position bigint NOT NULL DEFAULT 0;
WITH ordered AS(SELECT id,row_number() OVER(PARTITION BY project_id ORDER BY created_at DESC,id) AS n FROM issues) UPDATE issues i SET position=o.n FROM ordered o WHERE i.id=o.id;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS template text NOT NULL DEFAULT 'Custom Project';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS issue_types text[] NOT NULL DEFAULT ARRAY['Epic','Story','Task','Subtask','Bug','Improvement','Incident','Service Request','Change Request','Spike','Risk','Custom Issue'];
