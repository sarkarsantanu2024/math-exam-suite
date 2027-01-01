-- Photo of a student. The picture sits in its own table so that lists never load it; students.photo is its version.
ALTER TABLE students ADD COLUMN photo text;
CREATE TABLE student_photos (
  student_id uuid PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  data bytea NOT NULL CHECK (octet_length(data) <= 153600),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON student_photos (org_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON student_photos TO portal_app;
ALTER TABLE student_photos ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON student_photos USING (org_id = app_org()) WITH CHECK (org_id = app_org());
CREATE POLICY scope ON student_photos AS RESTRICTIVE USING (EXISTS (SELECT 1 FROM students s WHERE s.id = student_id)); -- only of students the caller may see
CREATE POLICY admin_ins ON student_photos AS RESTRICTIVE FOR INSERT WITH CHECK (app_is_admin());
CREATE POLICY admin_upd ON student_photos AS RESTRICTIVE FOR UPDATE USING (app_is_admin());
CREATE POLICY admin_del ON student_photos AS RESTRICTIVE FOR DELETE USING (app_is_admin());
