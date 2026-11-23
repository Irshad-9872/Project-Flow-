ALTER TABLE worklogs ADD COLUMN task_id text;
ALTER TABLE worklogs ADD COLUMN task_title text;

UPDATE worklogs w SET task_id=i.id,task_title=i.title
FROM issues i WHERE i.id=w.issue_id;

ALTER TABLE worklogs
  ALTER COLUMN task_id SET NOT NULL,
  ALTER COLUMN task_title SET NOT NULL,
  ALTER COLUMN issue_id DROP NOT NULL,
  DROP CONSTRAINT worklogs_issue_id_fkey,
  ADD CONSTRAINT worklogs_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE SET NULL;

CREATE INDEX worklog_project_date ON worklogs(project_id,work_date);

CREATE OR REPLACE FUNCTION set_worklog_dimensions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.project_id IS NULL THEN
    SELECT p.id,p.client_id INTO NEW.project_id,NEW.client_id
    FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.id=NEW.issue_id;
  END IF;
  IF NEW.task_id IS NULL THEN
    SELECT i.id,i.title INTO NEW.task_id,NEW.task_title FROM issues i WHERE i.id=NEW.issue_id;
  END IF;
  RETURN NEW;
END;
$$;
