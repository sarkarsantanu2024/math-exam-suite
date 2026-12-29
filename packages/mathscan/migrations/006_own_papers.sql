-- Papers the organiser or a centre printed itself: no codes on them, recognised by their printed sums.
-- scope: the centre a row belongs to. The host sets mathscan.scope for people who may only see their own centre.
CREATE FUNCTION mathscan.scope() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('mathscan.scope', true), '') $$;

ALTER TABLE mathscan.exams ADD COLUMN own boolean NOT NULL DEFAULT false, ADD COLUMN cadence text CHECK (cadence IN ('daily','monthly','exam')), ADD COLUMN scope text;
-- hand: a part a person gives marks for, e.g. "Draw the beads"
ALTER TABLE mathscan.questions ADD COLUMN hand boolean NOT NULL DEFAULT false;

-- One Start to Stop at the camera: the pages of one student. The student may be named afterwards.
CREATE TABLE mathscan.batches (
  id uuid PRIMARY KEY, tenant_id text NOT NULL, scope text, learner jsonb, held_on date NOT NULL,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE mathscan.batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON mathscan.batches USING (tenant_id = mathscan.tenant()) WITH CHECK (tenant_id = mathscan.tenant());

-- The same printed paper is used again every month: one sheet per student, paper and sitting ('2026-12' or '2026-12-24').
ALTER TABLE mathscan.sheets ADD COLUMN sitting text NOT NULL DEFAULT '', ADD COLUMN held_on date, ADD COLUMN scope text, ADD COLUMN named boolean NOT NULL DEFAULT true, ADD COLUMN batch uuid REFERENCES mathscan.batches ON DELETE SET NULL;
ALTER TABLE mathscan.sheets DROP CONSTRAINT sheets_exam_id_learner_ref_key, ADD UNIQUE (exam_id, learner_ref, sitting);
CREATE INDEX ON mathscan.sheets (batch) WHERE batch IS NOT NULL;
ALTER TABLE mathscan.scan_pages ADD COLUMN batch uuid REFERENCES mathscan.batches ON DELETE SET NULL, ADD COLUMN scope text;
-- region: where the answer is in this very picture. Own papers are photographed as they are, so the place differs each time.
ALTER TABLE mathscan.answers ADD COLUMN region jsonb;
ALTER TABLE mathscan.answers DROP CONSTRAINT answers_verdict_check, ADD CHECK (verdict IN ('correct','wrong','blank','unreadable','pending','marked'));

-- A person of one centre sees and changes only that centre's copies, and never a championship sheet.
CREATE POLICY scope ON mathscan.batches AS RESTRICTIVE USING (mathscan.scope() IS NULL OR scope = mathscan.scope());
CREATE POLICY scope ON mathscan.sheets AS RESTRICTIVE USING (mathscan.scope() IS NULL OR scope = mathscan.scope());
CREATE POLICY scope_see ON mathscan.exams AS RESTRICTIVE FOR SELECT USING (mathscan.scope() IS NULL OR (own AND (scope IS NULL OR scope = mathscan.scope())));
CREATE POLICY scope_add ON mathscan.exams AS RESTRICTIVE FOR INSERT WITH CHECK (mathscan.scope() IS NULL OR (own AND scope = mathscan.scope()));
CREATE POLICY scope_edit ON mathscan.exams AS RESTRICTIVE FOR UPDATE USING (mathscan.scope() IS NULL OR (own AND scope = mathscan.scope()));
CREATE POLICY scope_del ON mathscan.exams AS RESTRICTIVE FOR DELETE USING (mathscan.scope() IS NULL OR (own AND scope = mathscan.scope()));
CREATE POLICY scope_see ON mathscan.questions AS RESTRICTIVE FOR SELECT USING (mathscan.scope() IS NULL OR EXISTS (SELECT 1 FROM mathscan.exams e WHERE e.id = exam_id));
CREATE POLICY scope_add ON mathscan.questions AS RESTRICTIVE FOR INSERT WITH CHECK (mathscan.scope() IS NULL OR EXISTS (SELECT 1 FROM mathscan.exams e WHERE e.id = exam_id AND e.scope = mathscan.scope()));
CREATE POLICY scope_edit ON mathscan.questions AS RESTRICTIVE FOR UPDATE USING (mathscan.scope() IS NULL OR EXISTS (SELECT 1 FROM mathscan.exams e WHERE e.id = exam_id AND e.scope = mathscan.scope()));
CREATE POLICY scope_del ON mathscan.questions AS RESTRICTIVE FOR DELETE USING (mathscan.scope() IS NULL OR EXISTS (SELECT 1 FROM mathscan.exams e WHERE e.id = exam_id AND e.scope = mathscan.scope()));
CREATE POLICY scope ON mathscan.answers AS RESTRICTIVE USING (mathscan.scope() IS NULL OR EXISTS (SELECT 1 FROM mathscan.sheets s WHERE s.id = sheet_id));
CREATE POLICY scope ON mathscan.results AS RESTRICTIVE USING (mathscan.scope() IS NULL OR EXISTS (SELECT 1 FROM mathscan.sheets s WHERE s.id = sheet_id));
CREATE POLICY scope ON mathscan.scan_pages AS RESTRICTIVE USING (mathscan.scope() IS NULL OR scope = mathscan.scope() OR EXISTS (SELECT 1 FROM mathscan.sheets s WHERE s.id = sheet_id)) WITH CHECK (mathscan.scope() IS NULL OR scope = mathscan.scope() OR EXISTS (SELECT 1 FROM mathscan.sheets s WHERE s.id = sheet_id));
