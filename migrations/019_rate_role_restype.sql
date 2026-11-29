ALTER TABLE resource_rates ADD COLUMN IF NOT EXISTS role text;
ALTER TABLE members ADD COLUMN IF NOT EXISTS resource_type text CHECK(resource_type IN ('Internal','External'));
