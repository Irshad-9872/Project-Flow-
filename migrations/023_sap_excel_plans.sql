ALTER TABLE project_plans ADD COLUMN IF NOT EXISTS start_date date;
ALTER TABLE project_plans ADD COLUMN IF NOT EXISTS template_name text NOT NULL DEFAULT 'Custom';

ALTER TABLE project_phases ADD COLUMN IF NOT EXISTS wbs_code text NOT NULL DEFAULT '';

ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS wbs_code text NOT NULL DEFAULT '';
ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS workstream text NOT NULL DEFAULT '';
ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS clean_core boolean NOT NULL DEFAULT false;
ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT ARRAY[]::text[];
ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS day_number integer;
ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS duration_days integer;

CREATE TABLE IF NOT EXISTS project_plan_tasks(
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  deliverable_id integer NOT NULL REFERENCES project_deliverables(id) ON DELETE CASCADE,
  phase_id integer NOT NULL REFERENCES project_phases(id) ON DELETE CASCADE,
  project_id varchar(8) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  wbs_code text NOT NULL DEFAULT '',
  name text NOT NULL,
  workstream text NOT NULL DEFAULT '',
  clean_core boolean NOT NULL DEFAULT false,
  tags text[] NOT NULL DEFAULT ARRAY[]::text[],
  day_number integer,
  duration_days integer,
  assignee_id integer REFERENCES members(id) ON DELETE SET NULL,
  issue_id varchar(30) REFERENCES issues(id) ON DELETE SET NULL,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS project_plan_tasks_deliv_idx ON project_plan_tasks(deliverable_id, sort, id);
CREATE INDEX IF NOT EXISTS project_plan_tasks_project_idx ON project_plan_tasks(project_id, phase_id);
