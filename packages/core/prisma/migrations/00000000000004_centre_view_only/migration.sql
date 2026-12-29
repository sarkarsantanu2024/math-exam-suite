-- Centres look, they change nothing: the organiser registers students and makes every login.
CREATE POLICY centre_reads_ins ON students AS RESTRICTIVE FOR INSERT WITH CHECK (NOT app_is_centre());
CREATE POLICY centre_reads_upd ON students AS RESTRICTIVE FOR UPDATE USING (NOT app_is_centre());
CREATE POLICY centre_reads_del ON students AS RESTRICTIVE FOR DELETE USING (NOT app_is_centre());
CREATE POLICY centre_reads_ins ON registrations AS RESTRICTIVE FOR INSERT WITH CHECK (NOT app_is_centre());
CREATE POLICY centre_reads_upd ON registrations AS RESTRICTIVE FOR UPDATE USING (NOT app_is_centre());
CREATE POLICY centre_reads_del ON registrations AS RESTRICTIVE FOR DELETE USING (NOT app_is_centre());
DROP POLICY admin_ins ON memberships;
DROP POLICY admin_upd ON memberships;
CREATE POLICY admin_ins ON memberships AS RESTRICTIVE FOR INSERT WITH CHECK (app_is_admin());
CREATE POLICY admin_upd ON memberships AS RESTRICTIVE FOR UPDATE USING (app_is_admin());

-- The app role may not write usernames. This is the one way: an organiser, for a centre login of the open company that belongs to no other company.
CREATE FUNCTION rename_centre_login(p_user text, p_username text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ BEGIN
  IF NOT app_is_admin() OR p_username !~ '^[a-z][a-z0-9._-]{2,39}$'
    OR NOT EXISTS (SELECT 1 FROM memberships WHERE user_id = p_user AND org_id = app_org() AND role = 'centre_admin' AND deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM memberships WHERE user_id = p_user AND org_id <> app_org() AND deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM "user" WHERE id = p_user AND super_admin) THEN RAISE EXCEPTION 'not allowed'; END IF;
  UPDATE "user" SET username = p_username, "updatedAt" = now() WHERE id = p_user;
END $$;
REVOKE ALL ON FUNCTION rename_centre_login(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rename_centre_login(text, text) TO portal_app;
