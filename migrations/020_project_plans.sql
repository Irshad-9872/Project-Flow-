CREATE TABLE IF NOT EXISTS project_plans(
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id varchar(8) NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  organization_id integer NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  visible_statuses text[] NOT NULL DEFAULT ARRAY['To do','In progress','In review','Done'],
  created_by integer REFERENCES auth_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS project_phases(
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plan_id integer NOT NULL REFERENCES project_plans(id) ON DELETE CASCADE,
  project_id varchar(8) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS project_deliverables(
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phase_id integer NOT NULL REFERENCES project_phases(id) ON DELETE CASCADE,
  project_id varchar(8) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  due_date date,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS project_phases_plan_idx ON project_phases(plan_id, sort, id);
CREATE INDEX IF NOT EXISTS project_deliverables_phase_idx ON project_deliverables(phase_id, sort, id);

ALTER TABLE issues ADD COLUMN IF NOT EXISTS phase_id integer REFERENCES project_phases(id) ON DELETE SET NULL;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS deliverable_id integer REFERENCES project_deliverables(id) ON DELETE SET NULL;

ALTER TABLE master_items DROP CONSTRAINT IF EXISTS master_items_category_check;
ALTER TABLE master_items ADD CONSTRAINT master_items_category_check CHECK(category IN ('department','designation','status','role'));

INSERT INTO master_items(organization_id,category,value,sort)
SELECT o.id,v.category,v.value,v.sort FROM organizations o CROSS JOIN (VALUES
  ('role','Junior Developer',1),
  ('role','Senior Developer',2),
  ('role','Lead Developer',3),
  ('role','Full Stack Developer',4),
  ('role','Backend Developer',5),
  ('role','Frontend Developer',6),
  ('role','QA Engineer',7),
  ('role','DevOps Engineer',8),
  ('role','UI/UX Designer',9),
  ('role','Business Analyst',10),
  ('role','Solution Architect',11),
  ('role','Project Manager',12),
  ('role','Consultant',13)
) AS v(category,value,sort)
ON CONFLICT(organization_id,category,value) DO NOTHING;
