-- An examiner may also change the marks ranges of a level. The practice examiner only those of the demo championship.
CREATE FUNCTION app_sets_grades(p_cup uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT app_is_admin() OR (app_role() = 'examiner' AND (app_demo() <> 'only' OR p_cup = ANY (demo_cups()))) $$;
DROP POLICY admin_ins ON grade_bands;
DROP POLICY admin_upd ON grade_bands;
DROP POLICY admin_del ON grade_bands;
CREATE POLICY admin_ins ON grade_bands AS RESTRICTIVE FOR INSERT WITH CHECK (app_sets_grades(championship_id));
CREATE POLICY admin_upd ON grade_bands AS RESTRICTIVE FOR UPDATE USING (app_sets_grades(championship_id));
CREATE POLICY admin_del ON grade_bands AS RESTRICTIVE FOR DELETE USING (app_sets_grades(championship_id));
