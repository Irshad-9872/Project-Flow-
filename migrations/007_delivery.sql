ALTER TABLE sprints ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE sprints ADD COLUMN IF NOT EXISTS completed_at timestamptz;
CREATE TABLE IF NOT EXISTS issue_transitions(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,issue_id text NOT NULL REFERENCES issues(id) ON DELETE CASCADE,from_status text,to_status text NOT NULL,actor_id integer NOT NULL REFERENCES auth_users(id),created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS issue_transition_history ON issue_transitions(issue_id,created_at);
CREATE TABLE IF NOT EXISTS milestones(id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,project_id varchar(8) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,name text NOT NULL,target_date date NOT NULL,completed_at timestamptz);
