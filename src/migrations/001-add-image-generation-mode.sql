ALTER TABLE images
    ADD COLUMN generation_mode TEXT
    CHECK (generation_mode IN ('poster', 'high_detail'));

PRAGMA user_version = 1;
