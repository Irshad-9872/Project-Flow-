ALTER TABLE issues ADD COLUMN IF NOT EXISTS sla_paused_at timestamptz;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS sla_paused_ms bigint NOT NULL DEFAULT 0;
