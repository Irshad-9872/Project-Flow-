ALTER TABLE project_deliverables ADD COLUMN IF NOT EXISTS assignee_ids integer[] NOT NULL DEFAULT ARRAY[]::integer[];
ALTER TABLE project_phases ADD COLUMN IF NOT EXISTS start_date date;
ALTER TABLE project_phases ADD COLUMN IF NOT EXISTS due_date date;
