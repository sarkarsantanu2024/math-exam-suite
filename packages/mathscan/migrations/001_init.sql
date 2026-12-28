-- MathScan owns the "mathscan" schema and nothing else. It holds no foreign key to any host table:
-- learner_ref, group_ref and tenant_id are opaque text supplied by the host.
CREATE FUNCTION mathscan.tenant() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('mathscan.tenant_id', true), '') $$;

CREATE TABLE mathscan.exams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id text NOT NULL,
  title text NOT NULL, kind text NOT NULL, group_ref text NOT NULL, group_name text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  settings jsonb NOT NULL, layout jsonb,
  created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE TABLE mathscan.questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id text NOT NULL,
  exam_id uuid NOT NULL REFERENCES mathscan.exams ON DELETE CASCADE, no int NOT NULL,
  prompt text NOT NULL, lines jsonb, answer text NOT NULL, marks numeric(8,2) NOT NULL DEFAULT 1 CHECK (marks >= 0), UNIQUE (exam_id, no));
CREATE TABLE mathscan.sheets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id text NOT NULL,
  exam_id uuid NOT NULL REFERENCES mathscan.exams, token text NOT NULL UNIQUE,
  learner_ref text NOT NULL, learner_name text NOT NULL, learner_code text NOT NULL, learner_meta jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','partial','review','ready','finalized')),
  remarks text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (exam_id, learner_ref));
CREATE INDEX ON mathscan.sheets (tenant_id, status);
CREATE TABLE mathscan.scan_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id text NOT NULL,
  sheet_id uuid REFERENCES mathscan.sheets, page_no int, filename text NOT NULL, client_id text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','done','failed','replaced')),
  attempts int NOT NULL DEFAULT 0, error_code text, error text, locked_at timestamptz,
  original_key text NOT NULL, flat_key text, sharpness numeric, raw_response jsonb,   -- raw OCR output is never edited
  created_by text NOT NULL, created_by_name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz,
  UNIQUE (tenant_id, client_id));   -- an upload retried by the offline queue lands once
CREATE INDEX ON mathscan.scan_pages (tenant_id, status, created_at);
CREATE TABLE mathscan.answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id text NOT NULL,
  sheet_id uuid NOT NULL REFERENCES mathscan.sheets, question_id uuid NOT NULL REFERENCES mathscan.questions, page_id uuid NOT NULL REFERENCES mathscan.scan_pages,
  read_value text, candidates jsonb NOT NULL DEFAULT '[]', confidence numeric(5,4) NOT NULL, flags text[] NOT NULL DEFAULT '{}',
  state text NOT NULL CHECK (state IN ('auto','review','confirmed','edited','unreadable')),
  final_value text, verdict text NOT NULL CHECK (verdict IN ('correct','wrong','blank','unreadable','pending')), marks numeric(8,2) NOT NULL DEFAULT 0,
  reviewed_by text, reviewed_at timestamptz, UNIQUE (sheet_id, question_id));
CREATE INDEX ON mathscan.answers (tenant_id, state);
CREATE TABLE mathscan.results (
  sheet_id uuid PRIMARY KEY REFERENCES mathscan.sheets, tenant_id text NOT NULL, exam_id uuid NOT NULL REFERENCES mathscan.exams,
  correct int NOT NULL, wrong int NOT NULL, blank int NOT NULL, unreadable int NOT NULL,
  marks numeric(8,2) NOT NULL, max_marks numeric(8,2) NOT NULL, accuracy numeric(5,2) NOT NULL,
  finalized_by text NOT NULL, finalized_at timestamptz NOT NULL DEFAULT now(),
  delivery text NOT NULL DEFAULT 'pending' CHECK (delivery IN ('pending','delivered','failed')), delivery_error text, delivered_at timestamptz);
CREATE INDEX ON mathscan.results (tenant_id, exam_id);
CREATE TABLE mathscan.events (   -- append only history: corrections, finalisation, delivery
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, tenant_id text NOT NULL, entity text NOT NULL, entity_id uuid NOT NULL,
  action text NOT NULL, actor_id text, actor_name text, data jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON mathscan.events (tenant_id, entity, entity_id);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['exams','questions','sheets','scan_pages','answers','results','events'] LOOP
    EXECUTE format('ALTER TABLE mathscan.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON mathscan.%I USING (tenant_id = mathscan.tenant()) WITH CHECK (tenant_id = mathscan.tenant())', t);
  END LOOP;
END $$;
