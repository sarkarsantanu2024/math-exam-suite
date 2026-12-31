-- ---- where and when: every championship has its own place, times and halls ----
ALTER TABLE championships ADD COLUMN address text, ADD COLUMN map_url text CHECK (map_url IS NULL OR map_url ~ '^https?://'), ADD COLUMN contact_name text, ADD COLUMN contact_phone text, ADD COLUMN notes text;

-- The shifts are shared by all championships; day and times are set here for each one.
CREATE TABLE championship_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organisations(id),
  championship_id uuid NOT NULL REFERENCES championships(id) ON DELETE CASCADE, shift_id uuid NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  held_on date, report_at text CHECK (report_at ~ '^\d\d:\d\d$'), starts_at text CHECK (starts_at ~ '^\d\d:\d\d$'), ends_at text CHECK (ends_at ~ '^\d\d:\d\d$'),
  UNIQUE (championship_id, shift_id));
-- shift_id null: used in every shift. level_ids empty: for every level.
CREATE TABLE halls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL REFERENCES organisations(id),
  championship_id uuid NOT NULL REFERENCES championships(id) ON DELETE CASCADE, name text NOT NULL, place text,
  shift_id uuid REFERENCES shifts(id) ON DELETE CASCADE, level_ids uuid[] NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON halls (championship_id);
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['championship_shifts', 'halls'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  EXECUTE format('CREATE POLICY tenant ON %I USING (org_id = app_org()) WITH CHECK (org_id = app_org())', t);
  EXECUTE format('CREATE POLICY covered ON %I AS RESTRICTIVE FOR SELECT USING (EXISTS (SELECT 1 FROM championships h WHERE h.id = championship_id))', t); -- only of championships the caller may see
  EXECUTE format('CREATE POLICY admin_ins ON %I AS RESTRICTIVE FOR INSERT WITH CHECK (app_is_admin())', t);
  EXECUTE format('CREATE POLICY admin_upd ON %I AS RESTRICTIVE FOR UPDATE USING (app_is_admin())', t);
  EXECUTE format('CREATE POLICY admin_del ON %I AS RESTRICTIVE FOR DELETE USING (app_is_admin())', t);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO portal_app', t); END LOOP; END $$;

-- ---- a centre gives its own contact, so the head office can reach it. Nothing else of the centre can be changed this way. ----
CREATE FUNCTION save_my_contact(p_person text, p_phone text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ BEGIN
  IF app_role() IS DISTINCT FROM 'centre_admin' OR app_centre() IS NULL THEN RAISE EXCEPTION 'not allowed'; END IF;
  UPDATE centres SET contact_person = left(p_person, 80), phone = left(p_phone, 20), updated_at = now() WHERE id = app_centre() AND org_id = app_org(); END $$;
REVOKE ALL ON FUNCTION save_my_contact(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION save_my_contact(text, text) TO portal_app;
