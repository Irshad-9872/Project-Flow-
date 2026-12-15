ALTER TABLE issues ADD COLUMN IF NOT EXISTS assignee_ids integer[] NOT NULL DEFAULT ARRAY[]::integer[];
UPDATE issues SET assignee_ids = ARRAY[assignee] WHERE cardinality(assignee_ids) = 0;
CREATE INDEX IF NOT EXISTS issues_assignee_ids_gin_idx ON issues USING GIN(assignee_ids);
