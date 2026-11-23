CREATE TABLE clients (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES organizations(id),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  UNIQUE (organization_id, id)
);

ALTER TABLE projects ADD COLUMN client_id integer;
ALTER TABLE projects ADD CONSTRAINT projects_client_fk
  FOREIGN KEY (organization_id, client_id) REFERENCES clients (organization_id, id);
CREATE INDEX projects_client_idx ON projects (organization_id, client_id);
