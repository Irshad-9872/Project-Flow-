ALTER TABLE worklogs ADD COLUMN project_id varchar(8) REFERENCES projects(id);
ALTER TABLE worklogs ADD COLUMN client_id integer REFERENCES clients(id);
ALTER TABLE worklogs ADD COLUMN billable boolean NOT NULL DEFAULT false;
UPDATE worklogs w SET project_id=p.id,client_id=p.client_id
FROM issues i JOIN projects p ON p.id=i.project_id WHERE w.issue_id=i.id;
ALTER TABLE worklogs ALTER COLUMN project_id SET NOT NULL;

CREATE FUNCTION set_worklog_dimensions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.project_id IS NULL THEN
    SELECT p.id,p.client_id INTO NEW.project_id,NEW.client_id
    FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.id=NEW.issue_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER worklog_dimensions BEFORE INSERT ON worklogs
FOR EACH ROW EXECUTE FUNCTION set_worklog_dimensions();
