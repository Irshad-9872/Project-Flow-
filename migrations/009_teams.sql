ALTER TABLE organizations ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'UTC';
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'en';
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS working_hours integer NOT NULL DEFAULT 40 CHECK(working_hours BETWEEN 1 AND 168);
CREATE TABLE IF NOT EXISTS teams(id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,organization_id integer NOT NULL REFERENCES organizations(id),name text NOT NULL,lead_id integer REFERENCES auth_users(id),UNIQUE(organization_id,name));
CREATE TABLE IF NOT EXISTS team_members(team_id integer NOT NULL REFERENCES teams(id) ON DELETE CASCADE,user_id integer NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,PRIMARY KEY(team_id,user_id));
CREATE TABLE IF NOT EXISTS project_teams(project_id varchar(8) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,team_id integer NOT NULL REFERENCES teams(id) ON DELETE CASCADE,role text NOT NULL CHECK(role IN ('manager','member','viewer')),PRIMARY KEY(project_id,team_id));
ALTER TABLE project_members ADD COLUMN IF NOT EXISTS manual_role text CHECK(manual_role IN ('manager','member','viewer'));
UPDATE project_members SET manual_role=role;
