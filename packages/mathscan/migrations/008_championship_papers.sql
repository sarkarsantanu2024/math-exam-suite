-- A championship paper printed without codes. Its marks go to the students' championship results, like those of a coded sheet.
ALTER TABLE mathscan.exams DROP CONSTRAINT exams_cadence_check, ADD CONSTRAINT exams_cadence_check CHECK (cadence IN ('class', 'homework', 'daily', 'monthly', 'exam', 'championship'));
-- Centres never see the paper. Its copies carry no scope, so the older policies keep those away from them too.
CREATE POLICY cup_see ON mathscan.exams AS RESTRICTIVE FOR SELECT USING (mathscan.scope() IS NULL OR cadence IS DISTINCT FROM 'championship');
CREATE POLICY cup_add ON mathscan.exams AS RESTRICTIVE FOR INSERT WITH CHECK (mathscan.scope() IS NULL OR cadence IS DISTINCT FROM 'championship');
