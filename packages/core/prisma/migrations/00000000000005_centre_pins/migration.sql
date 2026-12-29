-- PINs of centre logins, encrypted by the app (AES-256-GCM, key from AUTH_SECRET), so the organiser can print a card again.
-- Only view-only centre logins are kept here. data is null when the centre chose its own PIN.
CREATE TABLE centre_pins (
  user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  data text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON centre_pins TO portal_app;
ALTER TABLE centre_pins ENABLE ROW LEVEL SECURITY;
CREATE POLICY admins ON centre_pins USING (org_id = app_org() AND app_is_admin()) WITH CHECK (org_id = app_org() AND app_is_admin()
  AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = centre_pins.user_id AND m.org_id = app_org() AND m.role IN ('centre_admin', 'centre_staff')));
-- a person who changes their own PIN takes it out of the organiser's view
CREATE FUNCTION forget_my_pin() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ UPDATE centre_pins SET data = NULL, updated_at = now() WHERE user_id = app_user() $$;
REVOKE ALL ON FUNCTION forget_my_pin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION forget_my_pin() TO portal_app;
