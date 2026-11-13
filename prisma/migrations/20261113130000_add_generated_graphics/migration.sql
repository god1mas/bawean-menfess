-- Local proposal only. Apply after the photo migration and a separate
-- production approval. Prisma Migrate does not wrap this file automatically.
BEGIN;

CREATE TABLE "app_private"."generated_graphic_job" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "actor_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "snapshot_at" TIMESTAMPTZ(6) NOT NULL,
  "held_count" INTEGER NOT NULL DEFAULT 0,
  "completed_at" TIMESTAMPTZ(6),
  CONSTRAINT "generated_graphic_job_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "generated_graphic_job_actor_user_id_fkey" FOREIGN KEY ("actor_user_id")
    REFERENCES "app_private"."auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "generated_graphic_job_held_count_check" CHECK ("held_count" >= 0)
);
CREATE INDEX "generated_graphic_job_created_at_idx"
  ON "app_private"."generated_graphic_job"("created_at" DESC);
CREATE UNIQUE INDEX "generated_graphic_one_open_job_idx"
  ON "app_private"."generated_graphic_job" ((true)) WHERE "completed_at" IS NULL;

CREATE TABLE "app_private"."generated_graphic" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "menfess_id" UUID NOT NULL,
  "creator_user_id" UUID NOT NULL,
  "job_id" UUID,
  "batch_id" UUID NOT NULL,
  "slide_index" SMALLINT NOT NULL,
  "object_path" VARCHAR(160) NOT NULL,
  "byte_size" INTEGER NOT NULL,
  "content_sha256" BYTEA NOT NULL,
  "state" VARCHAR(20) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deleted_at" TIMESTAMPTZ(6),
  "last_error_at" TIMESTAMPTZ(6),
  CONSTRAINT "generated_graphic_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "generated_graphic_menfess_id_fkey" FOREIGN KEY ("menfess_id")
    REFERENCES "app_private"."menfess"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "generated_graphic_creator_user_id_fkey" FOREIGN KEY ("creator_user_id")
    REFERENCES "app_private"."auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "generated_graphic_job_id_fkey" FOREIGN KEY ("job_id")
    REFERENCES "app_private"."generated_graphic_job"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "generated_graphic_state_check" CHECK ("state" IN ('STAGED', 'ACTIVE', 'DELETE_PENDING', 'CLEANING', 'DELETED')),
  CONSTRAINT "generated_graphic_slide_index_check" CHECK ("slide_index" BETWEEN 0 AND 11),
  CONSTRAINT "generated_graphic_size_check" CHECK ("byte_size" BETWEEN 1 AND 8388608),
  CONSTRAINT "generated_graphic_digest_check" CHECK (pg_catalog.octet_length("content_sha256") = 32),
  CONSTRAINT "generated_graphic_path_check" CHECK
    ("object_path" ~ '^graphics/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]png$'),
  CONSTRAINT "generated_graphic_retention_check" CHECK
    ("expires_at" = "created_at" + INTERVAL '30 days'),
  CONSTRAINT "generated_graphic_deleted_check" CHECK
    (("state" = 'DELETED') = ("deleted_at" IS NOT NULL)),
  CONSTRAINT "generated_graphic_attempts_check" CHECK ("attempts" >= 0)
);
CREATE UNIQUE INDEX "generated_graphic_object_path_key" ON "app_private"."generated_graphic"("object_path");
CREATE UNIQUE INDEX "generated_graphic_batch_id_slide_index_key" ON "app_private"."generated_graphic"("batch_id", "slide_index");
CREATE INDEX "generated_graphic_state_expires_at_idx" ON "app_private"."generated_graphic"("state", "expires_at");
CREATE INDEX "generated_graphic_menfess_id_created_at_idx" ON "app_private"."generated_graphic"("menfess_id", "created_at" DESC);
CREATE INDEX "generated_graphic_job_id_state_idx" ON "app_private"."generated_graphic"("job_id", "state");

CREATE TABLE "app_private"."generated_graphic_audit" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "menfess_id" UUID,
  "asset_id" UUID,
  "job_id" UUID,
  "actor_user_id" UUID,
  "action" VARCHAR(32) NOT NULL,
  "detail" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "generated_graphic_audit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "generated_graphic_audit_action_check" CHECK ("action" IN
    ('SAVED', 'SAVE_FAILED', 'QUEUED', 'DELETED', 'DELETE_FAILED', 'BULK_STARTED', 'BULK_COMPLETED'))
);
CREATE INDEX "generated_graphic_audit_menfess_id_created_at_idx"
  ON "app_private"."generated_graphic_audit"("menfess_id", "created_at" DESC);
CREATE INDEX "generated_graphic_audit_job_id_created_at_idx"
  ON "app_private"."generated_graphic_audit"("job_id", "created_at" DESC);

-- The runtime may only inspect its protected metadata and drive the explicit
-- state machine. No role other than postgres owns or can truncate these tables.
ALTER TABLE "app_private"."generated_graphic" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app_private"."generated_graphic_job" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app_private"."generated_graphic_audit" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "generated_graphic_runtime_select" ON "app_private"."generated_graphic"
  FOR SELECT TO "bawean_app" USING (true);
CREATE POLICY "generated_graphic_runtime_insert" ON "app_private"."generated_graphic"
  FOR INSERT TO "bawean_app" WITH CHECK (
    "state" = 'STAGED' AND "job_id" IS NULL AND "attempts" = 0
    AND "deleted_at" IS NULL AND "last_error_at" IS NULL
    AND "created_at" BETWEEN pg_catalog.clock_timestamp() - INTERVAL '5 minutes'
                         AND pg_catalog.clock_timestamp() + INTERVAL '1 minute'
  );
CREATE POLICY "generated_graphic_runtime_update" ON "app_private"."generated_graphic"
  FOR UPDATE TO "bawean_app" USING (true) WITH CHECK (true);
CREATE POLICY "generated_graphic_job_runtime_select" ON "app_private"."generated_graphic_job"
  FOR SELECT TO "bawean_app" USING (true);
CREATE POLICY "generated_graphic_job_runtime_insert" ON "app_private"."generated_graphic_job"
  FOR INSERT TO "bawean_app" WITH CHECK ("completed_at" IS NULL);
CREATE POLICY "generated_graphic_job_runtime_update" ON "app_private"."generated_graphic_job"
  FOR UPDATE TO "bawean_app" USING (true) WITH CHECK (true);
CREATE POLICY "generated_graphic_audit_runtime_select" ON "app_private"."generated_graphic_audit"
  FOR SELECT TO "bawean_app" USING (true);
CREATE POLICY "generated_graphic_audit_runtime_insert" ON "app_private"."generated_graphic_audit"
  FOR INSERT TO "bawean_app" WITH CHECK (true);

ALTER TABLE "app_private"."generated_graphic" OWNER TO "postgres";
ALTER TABLE "app_private"."generated_graphic_job" OWNER TO "postgres";
ALTER TABLE "app_private"."generated_graphic_audit" OWNER TO "postgres";
REVOKE ALL ON TABLE "app_private"."generated_graphic", "app_private"."generated_graphic_job",
  "app_private"."generated_graphic_audit" FROM PUBLIC, "anon", "authenticated", "service_role", "bawean_app";
GRANT SELECT ON TABLE "app_private"."generated_graphic", "app_private"."generated_graphic_job",
  "app_private"."generated_graphic_audit" TO "bawean_app";
-- Prisma 7's createMany supplies DEFAULT/NULL for omitted columns in its
-- INSERT statement; column-only INSERT grants do not cover that SQL shape.
-- The strict INSERT policy and immutable-field trigger compensate.
GRANT INSERT ON TABLE "app_private"."generated_graphic",
  "app_private"."generated_graphic_job", "app_private"."generated_graphic_audit" TO "bawean_app";
GRANT UPDATE ("state", "job_id", "attempts", "updated_at", "deleted_at", "last_error_at")
  ON "app_private"."generated_graphic" TO "bawean_app";
GRANT UPDATE ("completed_at") ON "app_private"."generated_graphic_job" TO "bawean_app";

CREATE FUNCTION "app_private"."guard_generated_graphic_mutation"()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'generated graphic metadata is protected' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD."state" = 'DELETED' OR
       (OLD."state" = 'STAGED' AND NEW."state" NOT IN ('STAGED','ACTIVE','DELETE_PENDING','CLEANING')) OR
       (OLD."state" = 'ACTIVE' AND NEW."state" NOT IN ('ACTIVE','DELETE_PENDING')) OR
       (OLD."state" = 'DELETE_PENDING' AND NEW."state" NOT IN ('DELETE_PENDING','CLEANING','ACTIVE')) OR
       (OLD."state" = 'CLEANING' AND NEW."state" NOT IN ('CLEANING','DELETE_PENDING','DELETED')) OR
       (NEW."state" = 'DELETED' AND OLD."state" <> 'CLEANING') THEN
      RAISE EXCEPTION 'invalid generated graphic state transition' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "generated_graphic_state_guard" BEFORE UPDATE OR DELETE ON "app_private"."generated_graphic"
  FOR EACH ROW EXECUTE FUNCTION "app_private"."guard_generated_graphic_mutation"();
CREATE TRIGGER "generated_graphic_no_truncate" BEFORE TRUNCATE ON "app_private"."generated_graphic"
  FOR EACH STATEMENT EXECUTE FUNCTION "app_private"."guard_generated_graphic_mutation"();

CREATE FUNCTION "app_private"."guard_generated_graphic_audit"()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'generated graphic audit is append-only' USING ERRCODE = '42501';
END;
$$;
CREATE TRIGGER "generated_graphic_audit_append_only" BEFORE UPDATE OR DELETE ON "app_private"."generated_graphic_audit"
  FOR EACH ROW EXECUTE FUNCTION "app_private"."guard_generated_graphic_audit"();
CREATE TRIGGER "generated_graphic_audit_no_truncate" BEFORE TRUNCATE ON "app_private"."generated_graphic_audit"
  FOR EACH STATEMENT EXECUTE FUNCTION "app_private"."guard_generated_graphic_audit"();

-- Parent row serialization prevents legal holds and moderation from racing a
-- claimed Storage deletion. The existing owner-only legal-hold function uses
-- UPDATE menfess, so it also passes through this guard.
CREATE FUNCTION "app_private"."guard_generated_graphic_parent"()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (NEW."status" IS DISTINCT FROM OLD."status" OR
      (NEW."legal_hold_at" IS NOT NULL AND OLD."legal_hold_at" IS NULL))
     AND EXISTS (SELECT 1 FROM "app_private"."generated_graphic"
                 WHERE "menfess_id" = OLD."id" AND "state" = 'CLEANING') THEN
    RAISE EXCEPTION 'generated graphic cleanup in progress; retry' USING ERRCODE = '55P03';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "generated_graphic_parent_guard" BEFORE UPDATE OF "status", "legal_hold_at"
  ON "app_private"."menfess" FOR EACH ROW
  EXECUTE FUNCTION "app_private"."guard_generated_graphic_parent"();

CREATE FUNCTION "app_private"."queue_generated_graphic_on_parent"()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE affected_job UUID; affected_count INTEGER; queued_asset RECORD;
BEGIN
  IF NEW."legal_hold_at" IS NOT NULL THEN
    -- A job loses assets put on hold after its snapshot. Count them as held,
    -- clear their assignment and do not delete them if the hold is released
    -- before the 30-day expiry.
    FOR affected_job, affected_count IN
      WITH prior AS MATERIALIZED (
        SELECT "id", "job_id" FROM "app_private"."generated_graphic"
        WHERE "menfess_id" = NEW."id" AND "state" = 'DELETE_PENDING'
        FOR UPDATE
      ), reset AS (
        UPDATE "app_private"."generated_graphic" AS asset
        SET "state" = 'ACTIVE', "job_id" = NULL, "updated_at" = pg_catalog.clock_timestamp()
        FROM prior WHERE asset."id" = prior."id"
        RETURNING prior."job_id"
      ) SELECT "job_id", count(*)::integer FROM reset
        WHERE "job_id" IS NOT NULL GROUP BY "job_id"
    LOOP
      UPDATE "app_private"."generated_graphic_job"
      SET "held_count" = "held_count" + affected_count WHERE "id" = affected_job;
    END LOOP;
  ELSIF NEW."status" IN ('REJECTED','PUBLISHED') OR
        (OLD."legal_hold_at" IS NOT NULL AND NEW."legal_hold_at" IS NULL) THEN
    FOR queued_asset IN
      UPDATE "app_private"."generated_graphic"
      SET "state" = 'DELETE_PENDING', "updated_at" = pg_catalog.clock_timestamp()
      WHERE "menfess_id" = NEW."id" AND "state" = 'ACTIVE'
        AND (NEW."status" IN ('REJECTED','PUBLISHED') OR
             "expires_at" <= pg_catalog.clock_timestamp() + INTERVAL '3 days')
      RETURNING "id"
    LOOP
      INSERT INTO "app_private"."generated_graphic_audit" ("menfess_id", "asset_id", "action")
      VALUES (NEW."id", queued_asset."id", 'QUEUED');
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER "generated_graphic_parent_queue" AFTER UPDATE OF "status", "legal_hold_at"
  ON "app_private"."menfess" FOR EACH ROW
  EXECUTE FUNCTION "app_private"."queue_generated_graphic_on_parent"();

CREATE FUNCTION "app_private"."queue_expired_graphics"("batch_size" INTEGER DEFAULT 100)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE queued INTEGER;
BEGIN
  IF batch_size IS NULL OR batch_size < 1 OR batch_size > 500 THEN
    RAISE EXCEPTION 'invalid batch size' USING ERRCODE = '22023';
  END IF;
  WITH eligible AS MATERIALIZED (
    SELECT asset."id" FROM "app_private"."generated_graphic" AS asset
    JOIN "app_private"."menfess" AS menfess ON menfess."id" = asset."menfess_id"
    -- Queue at day 27 of the 30-day lifetime to leave a retry window.
    WHERE asset."state" = 'ACTIVE'
      AND asset."expires_at" <= pg_catalog.clock_timestamp() + INTERVAL '3 days'
      AND menfess."legal_hold_at" IS NULL
    ORDER BY asset."expires_at", asset."id" LIMIT batch_size
    FOR UPDATE OF menfess SKIP LOCKED
  ), changed AS (
    UPDATE "app_private"."generated_graphic" AS asset
    SET "state" = 'DELETE_PENDING', "updated_at" = pg_catalog.clock_timestamp()
    FROM eligible WHERE asset."id" = eligible."id" AND asset."state" = 'ACTIVE'
    RETURNING asset."id", asset."menfess_id"
  ), audit AS (
    INSERT INTO "app_private"."generated_graphic_audit" ("menfess_id", "asset_id", "action")
    SELECT "menfess_id", "id", 'QUEUED' FROM changed RETURNING "id"
  ) SELECT count(*)::integer INTO queued FROM audit;
  RETURN queued;
END;
$$;

CREATE TABLE "app_private"."graphic_render_bucket" (
  "user_id" UUID NOT NULL,
  "window_started_at" TIMESTAMPTZ(6) NOT NULL,
  "request_count" INTEGER NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "graphic_render_bucket_pkey" PRIMARY KEY ("user_id", "window_started_at"),
  CONSTRAINT "graphic_render_bucket_count_check" CHECK ("request_count" > 0)
);
CREATE INDEX "graphic_render_bucket_expires_at_idx" ON "app_private"."graphic_render_bucket"("expires_at");
ALTER TABLE "app_private"."graphic_render_bucket" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "app_private"."graphic_render_bucket" OWNER TO "postgres";
REVOKE ALL ON TABLE "app_private"."graphic_render_bucket"
  FROM PUBLIC, "anon", "authenticated", "service_role", "bawean_app";

CREATE FUNCTION "app_private"."consume_graphic_render_limit"("p_user_id" UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_now TIMESTAMPTZ(6) := pg_catalog.clock_timestamp();
        v_start TIMESTAMPTZ(6); v_count INTEGER;
BEGIN
  IF p_user_id IS NULL OR NOT EXISTS
    (SELECT 1 FROM "app_private"."auth_user" WHERE "id" = p_user_id AND "role" = 'admin') THEN
    RAISE EXCEPTION 'administrator required' USING ERRCODE = '42501';
  END IF;
  v_start := pg_catalog.date_bin(INTERVAL '1 minute', v_now, TIMESTAMPTZ '1970-01-01 00:00:00+00');
  DELETE FROM "app_private"."graphic_render_bucket" WHERE ctid IN (
    SELECT ctid FROM "app_private"."graphic_render_bucket" WHERE "expires_at" <= v_now
    ORDER BY "expires_at" LIMIT 32 FOR UPDATE SKIP LOCKED
  );
  INSERT INTO "app_private"."graphic_render_bucket" AS bucket
    ("user_id", "window_started_at", "request_count", "expires_at")
    VALUES (p_user_id, v_start, 1, v_start + INTERVAL '1 minute')
    ON CONFLICT ("user_id", "window_started_at") DO UPDATE
      SET "request_count" = bucket."request_count" + 1
      WHERE bucket."request_count" <= 60
    RETURNING "request_count" INTO v_count;
  RETURN FOUND AND v_count <= 60;
END;
$$;

-- Existing owner-only retention must skip PNGs not yet removed from Storage.
-- Deleted tombstones may be removed after the physical object is gone.
CREATE OR REPLACE FUNCTION "app_private"."run_retention_cleanup"("batch_size" INTEGER DEFAULT 500)
RETURNS TABLE ("menfess_deleted" INTEGER, "moderation_logs_deleted" INTEGER,
  "publication_removals_deleted" INTEGER, "rate_limit_rows_deleted" INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE candidate_ids UUID[]; started TIMESTAMPTZ(6) := pg_catalog.clock_timestamp();
BEGIN
  IF batch_size IS NULL OR batch_size < 1 OR batch_size > 5000 THEN
    RAISE EXCEPTION 'batch_size must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(7231072001);
  SELECT pg_catalog.array_agg(candidate."id") INTO candidate_ids FROM (
    SELECT menfess."id" FROM "app_private"."menfess" AS menfess
    WHERE menfess."legal_hold_at" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "app_private"."menfess_photo" AS photo
                      WHERE photo."menfess_id" = menfess."id" AND photo."state" <> 'RETENTION_CLEANED')
      AND NOT EXISTS (SELECT 1 FROM "app_private"."generated_graphic" AS asset
                      WHERE asset."menfess_id" = menfess."id" AND asset."state" <> 'DELETED')
      AND (
        (menfess."status" = 'PENDING' AND menfess."submitted_at" <= pg_catalog.clock_timestamp() - INTERVAL '90 days')
        OR (menfess."status" = 'APPROVED' AND EXISTS (
          SELECT 1 FROM "app_private"."moderation_log" AS log WHERE log."menfess_id" = menfess."id"
            AND log."action" = 'APPROVE' AND log."created_at" <= pg_catalog.clock_timestamp() - INTERVAL '90 days'))
        OR (menfess."status" = 'REJECTED' AND EXISTS (
          SELECT 1 FROM "app_private"."moderation_log" AS log WHERE log."menfess_id" = menfess."id"
            AND log."action" = 'REJECT' AND log."created_at" <= pg_catalog.clock_timestamp() - INTERVAL '90 days'))
        OR (menfess."status" = 'PUBLISHED' AND menfess."published_at" <= pg_catalog.clock_timestamp() - INTERVAL '365 days')
      )
    ORDER BY menfess."submitted_at", menfess."id" LIMIT batch_size
    FOR UPDATE OF menfess SKIP LOCKED
  ) AS candidate;
  menfess_deleted := 0; moderation_logs_deleted := 0; publication_removals_deleted := 0;
  IF candidate_ids IS NOT NULL THEN
    PERFORM pg_catalog.set_config('app.retention_cleanup', 'enabled', true);
    DELETE FROM "app_private"."generated_graphic"
      WHERE "menfess_id" = ANY(candidate_ids) AND "state" = 'DELETED';
    DELETE FROM "app_private"."menfess_photo"
      WHERE "menfess_id" = ANY(candidate_ids) AND "state" = 'RETENTION_CLEANED';
    DELETE FROM "app_private"."publication_removal" WHERE "menfess_id" = ANY(candidate_ids);
    GET DIAGNOSTICS publication_removals_deleted = ROW_COUNT;
    DELETE FROM "app_private"."moderation_log" WHERE "menfess_id" = ANY(candidate_ids);
    GET DIAGNOSTICS moderation_logs_deleted = ROW_COUNT;
    DELETE FROM "app_private"."menfess" WHERE "id" = ANY(candidate_ids) AND "legal_hold_at" IS NULL;
    GET DIAGNOSTICS menfess_deleted = ROW_COUNT;
  END IF;
  DELETE FROM "app_private"."rate_limit_bucket" WHERE ctid IN (
    SELECT ctid FROM "app_private"."rate_limit_bucket" WHERE "expires_at" <= pg_catalog.clock_timestamp()
    ORDER BY "expires_at" LIMIT batch_size FOR UPDATE SKIP LOCKED
  );
  GET DIAGNOSTICS rate_limit_rows_deleted = ROW_COUNT;
  INSERT INTO "app_private"."retention_cleanup_run"
    ("started_at", "finished_at", "menfess_deleted", "moderation_logs_deleted",
     "publication_removals_deleted", "rate_limit_rows_deleted")
    VALUES (started, pg_catalog.clock_timestamp(), menfess_deleted,
            moderation_logs_deleted, publication_removals_deleted, rate_limit_rows_deleted);
  RETURN NEXT;
END;
$$;

-- Owner-only tombstone removal from the retention function is the sole DELETE
-- exception. Runtime has no DELETE grant, and ordinary mutations fail closed.
CREATE OR REPLACE FUNCTION "app_private"."guard_generated_graphic_mutation"()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' OR (TG_OP = 'DELETE' AND
      (SESSION_USER <> 'postgres' OR pg_catalog.current_setting('app.retention_cleanup', true) <> 'enabled'
       OR OLD."state" <> 'DELETED')) THEN
    RAISE EXCEPTION 'generated graphic metadata is protected' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD."state" = 'DELETED' OR
      NEW."id" IS DISTINCT FROM OLD."id" OR NEW."menfess_id" IS DISTINCT FROM OLD."menfess_id" OR
      NEW."creator_user_id" IS DISTINCT FROM OLD."creator_user_id" OR
      NEW."batch_id" IS DISTINCT FROM OLD."batch_id" OR NEW."slide_index" IS DISTINCT FROM OLD."slide_index" OR
      NEW."object_path" IS DISTINCT FROM OLD."object_path" OR NEW."byte_size" IS DISTINCT FROM OLD."byte_size" OR
      NEW."content_sha256" IS DISTINCT FROM OLD."content_sha256" OR
      NEW."created_at" IS DISTINCT FROM OLD."created_at" OR NEW."expires_at" IS DISTINCT FROM OLD."expires_at" OR
      (OLD."state" = 'STAGED' AND NEW."state" NOT IN ('STAGED','ACTIVE','DELETE_PENDING','CLEANING')) OR
      (OLD."state" = 'ACTIVE' AND NEW."state" NOT IN ('ACTIVE','DELETE_PENDING')) OR
      (OLD."state" = 'DELETE_PENDING' AND NEW."state" NOT IN ('DELETE_PENDING','CLEANING','ACTIVE')) OR
      (OLD."state" = 'CLEANING' AND NEW."state" NOT IN ('CLEANING','DELETE_PENDING','DELETED'))) THEN
    RAISE EXCEPTION 'invalid generated graphic state transition' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION "app_private"."guard_generated_graphic_mutation"() OWNER TO "postgres";
ALTER FUNCTION "app_private"."guard_generated_graphic_audit"() OWNER TO "postgres";
ALTER FUNCTION "app_private"."guard_generated_graphic_parent"() OWNER TO "postgres";
ALTER FUNCTION "app_private"."queue_generated_graphic_on_parent"() OWNER TO "postgres";
ALTER FUNCTION "app_private"."queue_expired_graphics"(INTEGER) OWNER TO "postgres";
ALTER FUNCTION "app_private"."consume_graphic_render_limit"(UUID) OWNER TO "postgres";
REVOKE ALL ON FUNCTION "app_private"."guard_generated_graphic_mutation"(),
  "app_private"."guard_generated_graphic_audit"(),
  "app_private"."guard_generated_graphic_parent"(),
  "app_private"."queue_generated_graphic_on_parent"(),
  "app_private"."queue_expired_graphics"(INTEGER),
  "app_private"."consume_graphic_render_limit"(UUID)
  FROM PUBLIC, "anon", "authenticated", "service_role", "bawean_app";
GRANT EXECUTE ON FUNCTION "app_private"."queue_expired_graphics"(INTEGER),
  "app_private"."consume_graphic_render_limit"(UUID) TO "bawean_app";
COMMIT;
