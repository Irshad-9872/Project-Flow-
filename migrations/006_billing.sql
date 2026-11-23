ALTER TABLE organization_plans ADD COLUMN IF NOT EXISTS provider text;
ALTER TABLE organization_plans ADD COLUMN IF NOT EXISTS external_subscription text;
ALTER TABLE organization_plans ADD COLUMN IF NOT EXISTS last_provider_event_at timestamptz;
CREATE TABLE IF NOT EXISTS billing_checkouts(id uuid PRIMARY KEY,organization_id integer NOT NULL REFERENCES organizations(id),provider text NOT NULL,plan text NOT NULL,seats integer NOT NULL,external_id text,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS billing_records(id text PRIMARY KEY,organization_id integer NOT NULL REFERENCES organizations(id),provider text NOT NULL,amount bigint NOT NULL,currency text NOT NULL,status text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE organization_plans ADD COLUMN IF NOT EXISTS active_checkout_id uuid REFERENCES billing_checkouts(id);
ALTER TABLE organization_plans ADD COLUMN IF NOT EXISTS trial_expires_at timestamptz DEFAULT now()+interval '14 days';
ALTER TABLE billing_records ADD COLUMN IF NOT EXISTS invoice_url text;
