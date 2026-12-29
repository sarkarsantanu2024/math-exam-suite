-- Company logo. The picture sits in its own table so that reading a company never loads it; organisations.logo is its version.
ALTER TABLE organisations ADD COLUMN logo text;
CREATE TABLE organisation_logos (
  org_id uuid PRIMARY KEY REFERENCES organisations(id) ON DELETE CASCADE,
  data bytea NOT NULL CHECK (octet_length(data) <= 524288),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON organisation_logos TO portal_app;
ALTER TABLE organisation_logos ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON organisation_logos USING (org_id = app_org()) WITH CHECK (org_id = app_org());
CREATE POLICY admin_ins ON organisation_logos AS RESTRICTIVE FOR INSERT WITH CHECK (app_is_admin());
CREATE POLICY admin_upd ON organisation_logos AS RESTRICTIVE FOR UPDATE USING (app_is_admin());
CREATE POLICY admin_del ON organisation_logos AS RESTRICTIVE FOR DELETE USING (app_is_admin());

-- public, no login: the sign-in and result pages show the company's name, colour and logo, nothing else
CREATE FUNCTION public_brand(p_slug text) RETURNS TABLE (name text, slug text, primary_color text, logo text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.name, o.slug, o.primary_color, o.logo FROM organisations o WHERE o.slug = p_slug AND o.status = 'active' $$;
CREATE FUNCTION public_logo(p_slug text) RETURNS TABLE (logo text, data bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.logo, l.data FROM organisations o JOIN organisation_logos l ON l.org_id = o.id WHERE o.slug = p_slug $$;
REVOKE ALL ON FUNCTION public_brand(text), public_logo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_brand(text), public_logo(text) TO portal_app;
