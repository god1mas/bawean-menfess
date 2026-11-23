BEGIN;

ALTER TABLE "app_private"."menfess"
  ADD COLUMN "song_request" VARCHAR(150);

GRANT INSERT ("song_request") ON TABLE "app_private"."menfess" TO "bawean_app";

COMMIT;
