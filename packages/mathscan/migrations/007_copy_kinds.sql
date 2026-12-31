-- Class copies and homework copies beside the daily, monthly and exam papers.
ALTER TABLE mathscan.exams DROP CONSTRAINT exams_cadence_check, ADD CONSTRAINT exams_cadence_check CHECK (cadence IN ('class', 'homework', 'daily', 'monthly', 'exam'));
