-- How many corner marks the picture showed. With fewer than four, the page is lined up by its printed boxes when it is read.
ALTER TABLE mathscan.scan_pages ADD COLUMN corners smallint NOT NULL DEFAULT 4;
