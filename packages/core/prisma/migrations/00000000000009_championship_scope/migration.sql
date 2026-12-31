-- ---- who a championship is for ----
-- Both lists empty: every centre. Otherwise the centres of these zones, plus the centres named one by one.
ALTER TABLE championships ADD COLUMN stage text CHECK (stage IN ('district', 'zone', 'state', 'national', 'open')), ADD COLUMN subject text CHECK (subject IN ('abacus', 'vedic', 'school', 'mixed')),
  ADD COLUMN zone_ids uuid[] NOT NULL DEFAULT '{}', ADD COLUMN centre_ids uuid[] NOT NULL DEFAULT '{}';

-- Does it cover this centre? Definer: the answer must not depend on which centres the caller may see.
CREATE FUNCTION cup_covers(p_zones uuid[], p_centres uuid[], p_centre uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (cardinality(p_zones) = 0 AND cardinality(p_centres) = 0) OR p_centre = ANY (p_centres) OR EXISTS (SELECT 1 FROM centres c WHERE c.id = p_centre AND c.zone_id = ANY (p_zones)) $$;
-- May the caller know about it? Everyone at the head office; a centre or zone only when it takes part, or did.
CREATE FUNCTION cup_open(p_cup uuid, p_zones uuid[], p_centres uuid[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN app_is_centre() THEN cup_covers(p_zones, p_centres, app_centre()) OR EXISTS (SELECT 1 FROM registrations g WHERE g.championship_id = p_cup AND g.centre_id = app_centre() AND g.deleted_at IS NULL)
    WHEN app_role() = 'zone_coordinator' THEN (cardinality(p_zones) = 0 AND cardinality(p_centres) = 0) OR app_zone() = ANY (p_zones) OR EXISTS (SELECT 1 FROM centres c WHERE c.id = ANY (p_centres) AND c.zone_id = app_zone())
    ELSE true END $$;
CREATE POLICY covered ON championships AS RESTRICTIVE FOR SELECT USING (cup_open(id, zone_ids, centre_ids));
CREATE FUNCTION centre_takes_part() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ BEGIN
  IF NOT (SELECT cup_covers(h.zone_ids, h.centre_ids, NEW.centre_id) FROM championships h WHERE h.id = NEW.championship_id) THEN RAISE EXCEPTION 'centre does not take part in this championship'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER centre_takes_part BEFORE INSERT OR UPDATE OF centre_id, championship_id ON registrations FOR EACH ROW EXECUTE FUNCTION centre_takes_part();

-- ---- position by marks range, or simply by highest marks ----
-- A level that ranks by marks may still keep its grade table: class copies of that level get their grade from it.
ALTER TABLE levels ADD COLUMN rank_by text NOT NULL DEFAULT 'table' CHECK (rank_by IN ('table', 'marks'));
CREATE OR REPLACE FUNCTION recompute_positions(p_championship uuid, p_level uuid DEFAULT NULL, p_force boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE rule jsonb; n integer; BEGIN
  IF NOT (app_is_admin() OR app_role() = 'examiner') THEN RAISE EXCEPTION 'not allowed'; END IF;
  SELECT ranking_rule INTO rule FROM championships WHERE id = p_championship AND org_id = app_org();
  IF rule IS NULL THEN RAISE EXCEPTION 'championship not found'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(p_championship::text));
  WITH sets AS (SELECT DISTINCT b.level_id, b.shift_id FROM grade_bands b JOIN levels l ON l.id = b.level_id AND l.rank_by = 'table' WHERE b.championship_id = p_championship),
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

-- ---- centre ranking: most 1st places, then 2nd, then 3rd, then all positions. Equal centres share a rank. ----
-- A centre gets its own line only, worked out from published results. final is false while results are still held back.
CREATE FUNCTION centre_ranking(p_cup uuid, p_shift uuid DEFAULT NULL, p_level uuid DEFAULT NULL)
RETURNS TABLE (centre_id uuid, code text, name text, zone_id uuid, zone text, marked int, p1 int, p2 int, p3 int, placed int, average float, rank int, centres int, zone_rank int, zone_centres int, final boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH cup AS (SELECT h.id FROM championships h WHERE h.id = p_cup AND h.org_id = app_org() AND h.deleted_at IS NULL AND cup_open(h.id, h.zone_ids, h.centre_ids)
      AND CASE app_demo() WHEN 'on' THEN true WHEN 'only' THEN h.demo ELSE NOT h.demo END),
  hits AS (SELECT g.centre_id AS cid, s.position AS pos, s.marks, s.published_at FROM cup JOIN registrations g ON g.championship_id = cup.id AND g.deleted_at IS NULL JOIN results s ON s.registration_id = g.id AND s.deleted_at IS NULL
      WHERE (p_shift IS NULL OR g.shift_id = p_shift) AND (p_level IS NULL OR g.level_id = p_level)),
  sums AS (SELECT cid, count(*) AS n, count(*) FILTER (WHERE pos = 1) AS a, count(*) FILTER (WHERE pos = 2) AS b, count(*) FILTER (WHERE pos = 3) AS c, count(pos) AS d, round(avg(marks), 1) AS avg FROM hits WHERE NOT app_is_centre() OR published_at IS NOT NULL GROUP BY cid),
  ranked AS (SELECT x.*, c.code AS ccode, c.name AS cname, c.zone_id AS zid, z.name AS zname, rank() OVER w AS r, count(*) OVER () AS total, rank() OVER (PARTITION BY c.zone_id ORDER BY a DESC, b DESC, x.c DESC, d DESC) AS zr, count(*) OVER (PARTITION BY c.zone_id) AS zt
      FROM sums x JOIN centres c ON c.id = x.cid JOIN zones z ON z.id = c.zone_id WINDOW w AS (ORDER BY a DESC, b DESC, x.c DESC, d DESC))
  SELECT cid, ccode, cname, zid, zname, n::int, a::int, b::int, r.c::int, d::int, avg::float, r.r::int, total::int, zr::int, zt::int, NOT EXISTS (SELECT 1 FROM hits WHERE published_at IS NULL)
  FROM ranked r WHERE app_sees_all_centres() OR (app_is_centre() AND cid = app_centre()) OR (app_role() = 'zone_coordinator' AND zid = app_zone()) ORDER BY r.r, ccode $$;

-- ---- the centre's own class: students who are taught there, whether or not they enter a championship ----
ALTER TABLE students ADD COLUMN class_level text, ADD COLUMN class_code text;
CREATE FUNCTION student_registered(p_student uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT EXISTS (SELECT 1 FROM registrations g WHERE g.student_id = p_student) $$;
-- Centres add and correct their own class students. Whoever the head office registered stays in the head office's hands.
DROP POLICY centre_reads_ins ON students;
DROP POLICY centre_reads_upd ON students;
CREATE POLICY centre_own_ins ON students AS RESTRICTIVE FOR INSERT WITH CHECK (NOT app_is_centre() OR home_centre_id = app_centre());
CREATE POLICY centre_own_upd ON students AS RESTRICTIVE FOR UPDATE USING (NOT app_is_centre() OR (home_centre_id = app_centre() AND NOT student_registered(id))) WITH CHECK (NOT app_is_centre() OR home_centre_id = app_centre());

-- ---- a centre makes logins for its own teachers, nothing else ----
DROP POLICY admin_ins ON memberships;
DROP POLICY admin_upd ON memberships;
CREATE POLICY admin_ins ON memberships AS RESTRICTIVE FOR INSERT WITH CHECK (app_is_admin() OR (app_role() = 'centre_admin' AND role = 'centre_staff' AND centre_id = app_centre()));
CREATE POLICY admin_upd ON memberships AS RESTRICTIVE FOR UPDATE USING (app_is_admin() OR (app_role() = 'centre_admin' AND role = 'centre_staff' AND centre_id = app_centre()))
  WITH CHECK (app_is_admin() OR (app_role() = 'centre_admin' AND role = 'centre_staff' AND centre_id = app_centre()));

-- the head office's history is not for centres; everyone keeps sight of their own steps
CREATE POLICY own_steps ON audit_logs AS RESTRICTIVE FOR SELECT USING (NOT app_is_centre() OR actor_id = app_user());

REVOKE ALL ON FUNCTION cup_covers(uuid[], uuid[], uuid), cup_open(uuid, uuid[], uuid[]), centre_takes_part(), centre_ranking(uuid, uuid, uuid), student_registered(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cup_covers(uuid[], uuid[], uuid), cup_open(uuid, uuid[], uuid[]), centre_ranking(uuid, uuid, uuid), student_registered(uuid) TO portal_app;
