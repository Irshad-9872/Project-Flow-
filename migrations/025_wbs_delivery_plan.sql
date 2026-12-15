ALTER TABLE project_phases ADD COLUMN IF NOT EXISTS phase_tag text NOT NULL DEFAULT '';
ALTER TABLE project_phases ADD COLUMN IF NOT EXISTS start_week integer;
ALTER TABLE project_phases ADD COLUMN IF NOT EXISTS end_week integer;
ALTER TABLE project_phases ADD COLUMN IF NOT EXISTS duration_days integer;
ALTER TABLE project_phases ADD COLUMN IF NOT EXISTS predecessor text NOT NULL DEFAULT '';
ALTER TABLE project_phases ADD COLUMN IF NOT EXISTS owner_resource text NOT NULL DEFAULT '';

ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS start_week integer;
ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS end_week integer;
ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS start_date date;
ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS predecessor text NOT NULL DEFAULT '';
ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS owner_resource text NOT NULL DEFAULT '';
ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS issue_id varchar(30) REFERENCES issues(id) ON DELETE SET NULL;

ALTER TABLE project_plan_tasks ADD COLUMN IF NOT EXISTS start_week integer;
ALTER TABLE project_plan_tasks ADD COLUMN IF NOT EXISTS end_week integer;
ALTER TABLE project_plan_tasks ADD COLUMN IF NOT EXISTS predecessor text NOT NULL DEFAULT '';
ALTER TABLE project_plan_tasks ADD COLUMN IF NOT EXISTS owner_resource text NOT NULL DEFAULT '';
