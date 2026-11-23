ALTER TABLE mail_jobs ADD COLUMN IF NOT EXISTS provider_message_id text;
ALTER TABLE mail_jobs ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'queued';
CREATE TABLE IF NOT EXISTS postmark_events(id text PRIMARY KEY,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS issue_watchers(issue_id text NOT NULL REFERENCES issues(id) ON DELETE CASCADE,user_id integer NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,PRIMARY KEY(issue_id,user_id));
CREATE TABLE IF NOT EXISTS issue_checklist(id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,issue_id text NOT NULL REFERENCES issues(id) ON DELETE CASCADE,title text NOT NULL,done boolean NOT NULL DEFAULT false);
