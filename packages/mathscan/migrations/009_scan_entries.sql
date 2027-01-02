-- One Start to Stop is one line of the scan report: the details page of a student and the answer sheets after it.
-- cover: what was read from the details page. paper: the paper its sheets belong to. replace: the examiner said this scan takes the place of the result that is there.
ALTER TABLE mathscan.batches ADD COLUMN cover jsonb, ADD COLUMN paper uuid REFERENCES mathscan.exams ON DELETE SET NULL, ADD COLUMN replace boolean NOT NULL DEFAULT false;
ALTER TABLE mathscan.scan_pages ADD COLUMN cover boolean NOT NULL DEFAULT false;
-- Papers need no setting up any more: the right answer is the sum of the printed numbers. A sum counts as read right (proven)
-- once a student came to the same answer or a person said so. Until then a person looks at every answer that differs.
ALTER TABLE mathscan.questions ADD COLUMN proven boolean NOT NULL DEFAULT true;
CREATE INDEX ON mathscan.scan_pages (batch) WHERE batch IS NOT NULL;
CREATE INDEX ON mathscan.scan_pages (sheet_id) WHERE sheet_id IS NOT NULL;
-- copies waiting for the old set-up page are read again with the new rules
UPDATE mathscan.scan_pages SET status = 'queued', attempts = 0, error = NULL, error_code = NULL WHERE status = 'failed' AND error_code = 'new_paper';
