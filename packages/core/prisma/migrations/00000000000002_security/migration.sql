-- Tenant isolation, scope isolation, ranking and public lookups.
-- The app connects as portal_app: not an owner, cannot bypass RLS.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portal_app') THEN
    CREATE ROLE portal_app NOLOGIN NOBYPASSRLS;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO portal_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO portal_app;
DO $$ BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON public._prisma_migrations FROM portal_app;
  END IF;
END $$;
REVOKE UPDATE, DELETE ON audit_logs FROM portal_app;      -- append only
REVOKE ALL ON rate_limits FROM portal_app;                -- only through hit_rate_limit()

-- ---- caller context, set per transaction ----
CREATE FUNCTION app_org() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;
CREATE FUNCTION app_user() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '') $$;
CREATE FUNCTION app_role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('app.role', true), '') $$;
CREATE FUNCTION app_zone() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.zone_id', true), '')::uuid $$;
CREATE FUNCTION app_centre() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.centre_id', true), '')::uuid $$;
CREATE FUNCTION app_shifts() RETURNS uuid[] LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('app.shift_ids', true), ''), '{}')::uuid[] $$;
CREATE FUNCTION app_is_centre() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT app_role() IN ('centre_admin', 'centre_staff') $$;
CREATE FUNCTION app_is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT app_role() IN ('owner', 'admin') $$;
-- Default deny: an unknown role sees no centre at all.
CREATE FUNCTION app_sees_all_centres() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT app_role() IN ('owner', 'admin', 'examiner', 'viewer') $$;

-- ---- generic tenant policy on every tenant table ----
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['memberships','audit_logs','championships','zones','shifts','centres','master_levels','levels',
    'students','registrations','results','certificates','grade_bands','import_batches','import_rows','report_exports'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (org_id = app_org()) WITH CHECK (org_id = app_org())', t);
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (org_id) REFERENCES organisations(id)', t, t || '_org_fk');
  END LOOP;
  -- setup data: everyone in the organisation reads, only admins write
  FOREACH t IN ARRAY ARRAY['championships','zones','shifts','centres','master_levels','levels','grade_bands'] LOOP
    EXECUTE format('CREATE POLICY admin_ins ON %I AS RESTRICTIVE FOR INSERT WITH CHECK (app_is_admin())', t);
    EXECUTE format('CREATE POLICY admin_upd ON %I AS RESTRICTIVE FOR UPDATE USING (app_is_admin())', t);
    EXECUTE format('CREATE POLICY admin_del ON %I AS RESTRICTIVE FOR DELETE USING (app_is_admin())', t);
  END LOOP;
END $$;

ALTER TABLE organisations ENABLE ROW LEVEL SECURITY;
CREATE POLICY org_read ON organisations FOR SELECT USING (
  id = app_org() OR EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = organisations.id AND m.user_id = app_user() AND m.deleted_at IS NULL));
CREATE POLICY org_update ON organisations FOR UPDATE USING (id = app_org() AND app_is_admin());

-- a user may always see their own memberships (needed before an organisation is chosen)
CREATE POLICY own_membership ON memberships FOR SELECT USING (user_id = app_user());
-- a centre admin may add and remove staff of their own centre, nothing else
CREATE POLICY admin_ins ON memberships AS RESTRICTIVE FOR INSERT WITH CHECK (app_is_admin() OR (app_role() = 'centre_admin' AND role = 'centre_staff' AND centre_id = app_centre()));
CREATE POLICY admin_upd ON memberships AS RESTRICTIVE FOR UPDATE USING (app_is_admin() OR (app_role() = 'centre_admin' AND role = 'centre_staff' AND centre_id = app_centre()));
CREATE POLICY admin_del ON memberships AS RESTRICTIVE FOR DELETE USING (app_is_admin());

-- ---- zone / centre / shift scope ----
CREATE POLICY scope ON centres AS RESTRICTIVE FOR SELECT USING (
  app_sees_all_centres()
  OR (app_role() = 'zone_coordinator' AND zone_id = app_zone())
  OR (app_is_centre() AND id = app_centre()));

CREATE FUNCTION app_can_see_centre(c uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE app_role()
    WHEN 'centre_admin' THEN c = app_centre()
    WHEN 'centre_staff' THEN c = app_centre()
    WHEN 'zone_coordinator' THEN EXISTS (SELECT 1 FROM centres x WHERE x.id = c AND x.zone_id = app_zone())
    ELSE app_sees_all_centres() END $$;

CREATE POLICY scope ON registrations AS RESTRICTIVE USING (
  app_can_see_centre(centre_id)
  AND (app_role() <> 'examiner' OR cardinality(app_shifts()) = 0 OR shift_id = ANY (app_shifts())));
CREATE POLICY write_ins ON registrations AS RESTRICTIVE FOR INSERT WITH CHECK (app_is_admin() OR app_is_centre());
CREATE POLICY write_upd ON registrations AS RESTRICTIVE FOR UPDATE USING (app_is_admin() OR app_is_centre() OR app_role() = 'zone_coordinator');

CREATE POLICY scope ON students AS RESTRICTIVE USING (
  app_sees_all_centres() OR app_can_see_centre(home_centre_id)
  OR EXISTS (SELECT 1 FROM registrations r WHERE r.student_id = students.id));
CREATE POLICY write_ins ON students AS RESTRICTIVE FOR INSERT WITH CHECK (app_is_admin() OR app_is_centre());
CREATE POLICY write_upd ON students AS RESTRICTIVE FOR UPDATE USING (app_is_admin() OR app_is_centre());

-- centres see results only after publishing
CREATE POLICY scope ON results AS RESTRICTIVE USING (
  app_is_admin()
  OR ((NOT app_is_centre() OR published_at IS NOT NULL)
      AND EXISTS (SELECT 1 FROM registrations r WHERE r.id = results.registration_id)));
CREATE POLICY write_ins ON results AS RESTRICTIVE FOR INSERT WITH CHECK (app_is_admin() OR app_role() = 'examiner');
CREATE POLICY write_upd ON results AS RESTRICTIVE FOR UPDATE USING (app_is_admin() OR app_role() = 'examiner');
CREATE POLICY write_del ON results AS RESTRICTIVE FOR DELETE USING (app_is_admin());

CREATE POLICY scope ON certificates AS RESTRICTIVE USING (
  app_is_admin() OR EXISTS (SELECT 1 FROM registrations r WHERE r.id = certificates.registration_id));
CREATE POLICY scope ON import_batches AS RESTRICTIVE USING (app_is_admin() OR created_by = app_user());
CREATE POLICY scope ON import_rows AS RESTRICTIVE USING (
  app_is_admin() OR EXISTS (SELECT 1 FROM import_batches b WHERE b.id = import_rows.batch_id));

-- ---- integrity ----
CREATE UNIQUE INDEX registrations_roll_live ON registrations (championship_id, upper(roll_no)) WHERE deleted_at IS NULL;
CREATE INDEX registrations_roll_lookup ON registrations (org_id, upper(roll_no));
ALTER TABLE results ADD CONSTRAINT marks_not_negative CHECK (marks >= 0);
ALTER TABLE grade_bands ADD CONSTRAINT band_order CHECK (min_marks >= 0 AND max_marks >= min_marks AND position BETWEEN 1 AND 99);
CREATE UNIQUE INDEX grade_bands_one ON grade_bands (level_id, coalesce(shift_id, '00000000-0000-0000-0000-000000000000'), position);
ALTER TABLE memberships ADD CONSTRAINT role_valid CHECK (role IN ('owner','admin','zone_coordinator','centre_admin','centre_staff','examiner','viewer'));

-- Marks can never exceed the level maximum, whoever writes them. Also stamps championship_id.
CREATE FUNCTION results_check() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; BEGIN
  SELECT g.championship_id, g.org_id, l.max_marks, l.code INTO r
    FROM registrations g JOIN levels l ON l.id = g.level_id WHERE g.id = NEW.registration_id;
  IF r.org_id IS DISTINCT FROM NEW.org_id THEN RAISE EXCEPTION 'registration belongs to another organisation'; END IF;
  IF NEW.marks > r.max_marks THEN
    RAISE EXCEPTION 'Marks % are above the maximum % for level %', NEW.marks, r.max_marks, r.code USING ERRCODE = 'check_violation';
  END IF;
  NEW.championship_id := r.championship_id;
  RETURN NEW;
END $$;
CREATE TRIGGER results_check BEFORE INSERT OR UPDATE OF marks, registration_id ON results FOR EACH ROW EXECUTE FUNCTION results_check();

-- ---- ranking ----
-- 1. Grade table: a level with grade bands ranks by marks range; many students share a position.
--    Bands set for a shift win over the level's general bands. Marks outside every band get no position.
-- 2. No grade table: championships.ranking_rule  type strict = 1,1,3 | dense = 1,1,2   scope championship | shift
-- Always per level. Positions set by hand survive unless p_force.
-- SECURITY DEFINER because an examiner limited to one shift must still rank against every shift.
CREATE FUNCTION recompute_positions(p_championship uuid, p_level uuid DEFAULT NULL, p_force boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE rule jsonb; n integer; BEGIN
  IF NOT (app_is_admin() OR app_role() = 'examiner') THEN RAISE EXCEPTION 'not allowed'; END IF;
  SELECT ranking_rule INTO rule FROM championships WHERE id = p_championship AND org_id = app_org();
  IF rule IS NULL THEN RAISE EXCEPTION 'championship not found'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(p_championship::text));
  WITH sets AS (SELECT DISTINCT level_id, shift_id FROM grade_bands WHERE championship_id = p_championship),
  ranked AS (
    SELECT s.id, CASE
        WHEN EXISTS (SELECT 1 FROM sets WHERE sets.level_id = g.level_id AND sets.shift_id = g.shift_id)
          THEN (SELECT min(b.position) FROM grade_bands b WHERE b.level_id = g.level_id AND b.shift_id = g.shift_id AND s.marks BETWEEN b.min_marks AND b.max_marks)
        WHEN EXISTS (SELECT 1 FROM sets WHERE sets.level_id = g.level_id AND sets.shift_id IS NULL)
          THEN (SELECT min(b.position) FROM grade_bands b WHERE b.level_id = g.level_id AND b.shift_id IS NULL AND s.marks BETWEEN b.min_marks AND b.max_marks)
        WHEN rule->>'type' = 'dense' THEN dense_rank() OVER w
        ELSE rank() OVER w END AS pos
    FROM results s JOIN registrations g ON g.id = s.registration_id
    WHERE s.championship_id = p_championship AND s.deleted_at IS NULL AND g.deleted_at IS NULL
      AND (p_level IS NULL OR g.level_id = p_level)
    WINDOW w AS (PARTITION BY g.level_id, CASE WHEN rule->>'scope' = 'shift' THEN g.shift_id END ORDER BY s.marks DESC))
  UPDATE results s SET position = ranked.pos, position_source = 'computed', override_reason = NULL, updated_at = now()
    FROM ranked WHERE ranked.id = s.id AND (p_force OR s.position_source = 'computed')
      AND (s.position IS DISTINCT FROM ranked.pos OR s.position_source <> 'computed');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- ---- reports (SECURITY INVOKER: the caller's row policies apply) ----
CREATE FUNCTION report_centre_matrix(p_championship uuid, p_zone uuid DEFAULT NULL, p_shift uuid DEFAULT NULL)
RETURNS TABLE (centre_id uuid, centre_code text, centre_name text, zone_name text, level_code text, level_order int,
  registered bigint, p1 bigint, p2 bigint, p3 bigint, p4 bigint, p5 bigint, other bigint) LANGUAGE sql STABLE AS $$
  SELECT c.id, c.code, c.name, z.name, l.code, l.sort_order, count(*),
    count(*) FILTER (WHERE s.position = 1), count(*) FILTER (WHERE s.position = 2),
    count(*) FILTER (WHERE s.position = 3), count(*) FILTER (WHERE s.position = 4),
    count(*) FILTER (WHERE s.position = 5), count(*) FILTER (WHERE s.position > 5)
  FROM registrations g JOIN centres c ON c.id = g.centre_id JOIN zones z ON z.id = c.zone_id JOIN levels l ON l.id = g.level_id
  LEFT JOIN results s ON s.registration_id = g.id AND s.deleted_at IS NULL
  WHERE g.championship_id = p_championship AND g.deleted_at IS NULL
    AND (p_zone IS NULL OR c.zone_id = p_zone) AND (p_shift IS NULL OR g.shift_id = p_shift)
  GROUP BY c.id, z.name, l.id ORDER BY c.code, l.sort_order $$;

CREATE FUNCTION report_zone_summary(p_championship uuid, p_shift uuid DEFAULT NULL, p_level uuid DEFAULT NULL)
RETURNS TABLE (zone_name text, centres bigint, registered bigint, with_marks bigint, average numeric, p1 bigint, p2 bigint, p3 bigint)
LANGUAGE sql STABLE AS $$
  SELECT z.name, count(DISTINCT c.id), count(*), count(s.id), round(avg(s.marks), 2),
    count(*) FILTER (WHERE s.position = 1), count(*) FILTER (WHERE s.position = 2), count(*) FILTER (WHERE s.position = 3)
  FROM registrations g JOIN centres c ON c.id = g.centre_id JOIN zones z ON z.id = c.zone_id
  LEFT JOIN results s ON s.registration_id = g.id AND s.deleted_at IS NULL
  WHERE g.championship_id = p_championship AND g.deleted_at IS NULL
    AND (p_shift IS NULL OR g.shift_id = p_shift) AND (p_level IS NULL OR g.level_id = p_level)
  GROUP BY z.id ORDER BY z.name $$;

-- ---- onboarding: runs before the caller has an organisation ----
CREATE FUNCTION create_organisation(p_name text, p_slug text, p_phone text, p_area text, p_city text, p_state text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o uuid; BEGIN
  IF app_user() IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  IF (SELECT count(*) FROM memberships WHERE user_id = app_user() AND role = 'owner') >= 5 THEN RAISE EXCEPTION 'too many organisations'; END IF;
  INSERT INTO organisations (name, slug, phone, area, city, state)
    VALUES (p_name, CASE WHEN EXISTS (SELECT 1 FROM organisations WHERE slug = p_slug) THEN p_slug || '-' || substr(md5(random()::text), 1, 5) ELSE p_slug END, p_phone, p_area, p_city, p_state) RETURNING id INTO o;
  INSERT INTO memberships (org_id, user_id, role) VALUES (o, app_user(), 'owner');
  RETURN o;
END $$;

-- A centre signs up under an organiser. It stays 'pending' and its login opens nothing until the organiser makes it active.
CREATE FUNCTION request_centre(p_slug text, p_name text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o uuid; z uuid; c uuid; BEGIN
  IF app_user() IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  SELECT id INTO o FROM organisations WHERE slug = lower(trim(p_slug)) AND status = 'active';
  IF o IS NULL THEN RAISE EXCEPTION 'unknown organiser code'; END IF;
  SELECT id INTO z FROM zones WHERE org_id = o ORDER BY (name = 'Direct') DESC, name LIMIT 1;
  INSERT INTO centres (org_id, code, name, zone_id, status) VALUES (o, 'NEW-' || upper(substr(md5(random()::text), 1, 5)), p_name, z, 'pending') RETURNING id INTO c;
  INSERT INTO memberships (org_id, user_id, role, centre_id) VALUES (o, app_user(), 'centre_admin', c);
  INSERT INTO audit_logs (org_id, actor_id, actor_name, action, entity, entity_id) VALUES (o, app_user(), p_name, 'centre.requested', 'centre', c::text);
  PERFORM set_config('app.org_id', o::text, true);
  PERFORM notify_people(ARRAY['owner','admin'], NULL, 'registration', 'A centre wants to join', p_name || ' signed up and is waiting for your approval.', '/centres?status=pending', 'centre.requested');
  PERFORM set_config('app.org_id', '', true);
  RETURN o;
END $$;
-- true while the centre is active: a pending or closed centre cannot open the app
CREATE FUNCTION app_centre_open(c uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT EXISTS (SELECT 1 FROM centres WHERE id = c AND status = 'active') $$;
CREATE FUNCTION waiting_for() RETURNS TABLE (organisation text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.name FROM memberships m JOIN centres c ON c.id = m.centre_id JOIN organisations o ON o.id = m.org_id WHERE m.user_id = app_user() AND m.deleted_at IS NULL AND c.status = 'pending' $$;

-- ---- super admin. Each function checks the flag itself; the app role cannot set it. ----
REVOKE INSERT, UPDATE ON "user" FROM portal_app;
GRANT INSERT (id, name, email, "emailVerified", image, username, phone, contact_email, "createdAt", "updatedAt"), UPDATE (name, image, phone, contact_email, "updatedAt") ON "user" TO portal_app;
CREATE FUNCTION is_super_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT super_admin FROM "user" WHERE id = app_user()), false) $$;
CREATE FUNCTION platform_organisations() RETURNS TABLE (id uuid, name text, slug text, primary_color text, roll_pattern text, phone text, area text, city text, state text, status text, created_at timestamptz, owner_name text, centres bigint, students bigint, logins bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.id, o.name, o.slug, o.primary_color, o.roll_pattern, o.phone, o.area, o.city, o.state, o.status, o.created_at,
    (SELECT u.name FROM memberships m JOIN "user" u ON u.id = m.user_id WHERE m.org_id = o.id AND m.role = 'owner' AND m.deleted_at IS NULL ORDER BY m.created_at LIMIT 1),
    (SELECT count(*) FROM centres c WHERE c.org_id = o.id), (SELECT count(*) FROM registrations g WHERE g.org_id = o.id AND g.deleted_at IS NULL),
    (SELECT count(*) FROM memberships m WHERE m.org_id = o.id AND m.deleted_at IS NULL)
  FROM organisations o WHERE is_super_admin() ORDER BY o.created_at DESC $$;
CREATE FUNCTION platform_set_status(p_org uuid, p_status text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ BEGIN
  IF NOT is_super_admin() OR p_status NOT IN ('active', 'suspended') THEN RAISE EXCEPTION 'not allowed'; END IF;
  UPDATE organisations SET status = p_status, updated_at = now() WHERE id = p_org;
  INSERT INTO audit_logs (org_id, actor_id, actor_name, action, entity, entity_id) SELECT p_org, app_user(), u.name, 'platform.' || p_status, 'organisation', p_org::text FROM "user" u WHERE u.id = app_user();
END $$;
CREATE FUNCTION clear_rate_limit(p_key text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ DELETE FROM rate_limits WHERE key = p_key $$;

-- ---- public, no login ----
CREATE FUNCTION public_result_lookup(p_slug text, p_roll text, p_dob date)
RETURNS TABLE (organisation text, championship text, year int, student text, roll_no text, centre text, level text, marks numeric, max_marks numeric, "position" int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.name, h.name, h.year, t.name, g.roll_no, c.name, l.code, s.marks, l.max_marks, s.position
  FROM organisations o JOIN registrations g ON g.org_id = o.id AND upper(g.roll_no) = upper(trim(p_roll)) AND g.deleted_at IS NULL
  JOIN students t ON t.id = g.student_id AND t.dob = p_dob AND t.deleted_at IS NULL
  JOIN results s ON s.registration_id = g.id AND s.deleted_at IS NULL AND s.published_at IS NOT NULL
  JOIN championships h ON h.id = g.championship_id AND h.deleted_at IS NULL
  JOIN levels l ON l.id = g.level_id JOIN centres c ON c.id = g.centre_id
  WHERE o.slug = p_slug ORDER BY h.year DESC $$;

CREATE FUNCTION verify_certificate(p_token text)
RETURNS TABLE (organisation text, championship text, student text, level text, "position" int, issued_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.name, h.name, t.name, l.code, s.position, e.issued_at
  FROM certificates e JOIN registrations g ON g.id = e.registration_id AND g.deleted_at IS NULL
  JOIN organisations o ON o.id = e.org_id JOIN students t ON t.id = g.student_id
  JOIN championships h ON h.id = g.championship_id JOIN levels l ON l.id = g.level_id
  JOIN results s ON s.registration_id = g.id AND s.deleted_at IS NULL AND s.published_at IS NOT NULL
  WHERE e.token = p_token $$;

CREATE FUNCTION hit_rate_limit(p_key text, p_max int, p_seconds int) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO rate_limits AS r (key, window_start, hits) VALUES (p_key, now(), 1)
  ON CONFLICT (key) DO UPDATE SET
    hits = CASE WHEN r.window_start < now() - make_interval(secs => p_seconds) THEN 1 ELSE r.hits + 1 END,
    window_start = CASE WHEN r.window_start < now() - make_interval(secs => p_seconds) THEN now() ELSE r.window_start END
  RETURNING hits <= p_max $$;

DO $$ DECLARE f text; BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.prosecdef LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO portal_app', f);
  END LOOP;
END $$;

-- Highest number used by a roll pattern. Returns only a number, so a centre learns nothing about other centres.
CREATE FUNCTION last_roll_number(p_championship uuid, p_pre text, p_post text) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(max(substr(roll_no, length(p_pre) + 1, length(roll_no) - length(p_pre) - length(p_post))::int), 0)
  FROM registrations WHERE championship_id = p_championship AND org_id = app_org()
    AND length(roll_no) BETWEEN length(p_pre) + length(p_post) + 1 AND length(p_pre) + length(p_post) + 8
    AND left(roll_no, length(p_pre)) = p_pre AND right(roll_no, length(p_post)) = p_post
    AND substr(roll_no, length(p_pre) + 1, length(roll_no) - length(p_pre) - length(p_post)) ~ '^[0-9]+$' $$;
-- Which of these roll numbers are already taken (import checks across centres).
CREATE FUNCTION taken_rolls(p_championship uuid, p_rolls text[]) RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT upper(roll_no) FROM registrations WHERE championship_id = p_championship AND org_id = app_org() AND deleted_at IS NULL AND upper(roll_no) = ANY (p_rolls) $$;
REVOKE ALL ON FUNCTION last_roll_number(uuid, text, text), taken_rolls(uuid, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION last_roll_number(uuid, text, text), taken_rolls(uuid, text[]) TO portal_app;

-- ---- notifications: everyone reads only their own; rows are written through notify_people() ----
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ADD CONSTRAINT notifications_org_fk FOREIGN KEY (org_id) REFERENCES organisations(id);
CREATE POLICY own ON notifications USING (org_id = app_org() AND user_id = app_user());
REVOKE INSERT, DELETE ON notifications FROM portal_app;
CREATE UNIQUE INDEX notifications_unread_group ON notifications (org_id, user_id, group_key) WHERE read_at IS NULL;
-- p_scope narrows zone coordinators and centre admins to those responsible for the given centres (null = all of them).
CREATE FUNCTION notify_people(p_roles text[], p_centres uuid[], p_kind text, p_title text, p_body text, p_href text, p_key text)
RETURNS TABLE (email text) LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH people AS (
    SELECT m.user_id, u.contact_email AS email FROM memberships m JOIN "user" u ON u.id = m.user_id
    WHERE m.org_id = app_org() AND m.deleted_at IS NULL AND m.role = ANY (p_roles) AND m.user_id IS DISTINCT FROM app_user()
      AND (p_centres IS NULL OR m.role NOT IN ('centre_admin', 'centre_staff', 'zone_coordinator')
        OR (m.role IN ('centre_admin', 'centre_staff') AND m.centre_id = ANY (p_centres))
        OR (m.role = 'zone_coordinator' AND m.zone_id IN (SELECT zone_id FROM centres WHERE id = ANY (p_centres))))),
  ins AS (
    INSERT INTO notifications AS n (org_id, user_id, kind, title, body, href, group_key)
      SELECT app_org(), user_id, p_kind, p_title, p_body, p_href, p_key FROM people
    ON CONFLICT (org_id, user_id, group_key) WHERE read_at IS NULL
      DO UPDATE SET count = n.count + 1, title = excluded.title, body = excluded.body, href = excluded.href, created_at = now()
    RETURNING n.user_id, n.count)
  SELECT p.email FROM people p JOIN ins ON ins.user_id = p.user_id WHERE ins.count = 1 AND p.email IS NOT NULL $$;
REVOKE ALL ON FUNCTION notify_people(text[], uuid[], text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notify_people(text[], uuid[], text, text, text, text, text) TO portal_app;
