-- Optional picture storage inside the database, for hosts without a permanent disk (MATHSCAN_STORAGE=database).
CREATE TABLE mathscan.files (key text PRIMARY KEY, tenant_id text NOT NULL, data bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE mathscan.files ALTER COLUMN data SET STORAGE EXTERNAL; -- JPEGs do not compress further
ALTER TABLE mathscan.files ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON mathscan.files USING (tenant_id = mathscan.tenant()) WITH CHECK (tenant_id = mathscan.tenant());
