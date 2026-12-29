-- A paper may be printed as a separate student page followed by plain answer sheets that carry no name.
-- blank_token: the code on plain sheets. It dies when the paper is changed, so old prints are refused.
ALTER TABLE mathscan.exams ADD COLUMN blank_token text UNIQUE;
-- student_sheet: whose page was scanned before this picture. retake: the examiner chose to replace that page.
ALTER TABLE mathscan.scan_pages ADD COLUMN student_sheet uuid REFERENCES mathscan.sheets ON DELETE SET NULL, ADD COLUMN retake boolean NOT NULL DEFAULT false;
