-- The organiser makes logins for many examiners at once and prints their cards again at any time, like those of the centres.
ALTER POLICY admins ON centre_pins WITH CHECK (org_id = app_org() AND app_is_admin()
  AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = centre_pins.user_id AND m.org_id = app_org() AND m.role IN ('centre_admin', 'centre_staff', 'examiner')));
