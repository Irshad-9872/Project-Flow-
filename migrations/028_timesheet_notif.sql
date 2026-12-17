ALTER TABLE timesheet_submissions ADD COLUMN IF NOT EXISTS approved_at timestamptz;
ALTER TABLE timesheet_submissions ADD COLUMN IF NOT EXISTS notif_dismissed boolean NOT NULL DEFAULT false;
UPDATE timesheet_submissions SET approved_at = COALESCE(approved_at, created_at) WHERE status = 'approved' AND approved_at IS NULL;
