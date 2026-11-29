-- PowerSync refuses a publication that leaves out truncate (PSYNC_S1142),
-- so 0001's "no truncate" setting is reverted to the default publish list.
ALTER PUBLICATION powersync SET (publish = 'insert, update, delete, truncate');
--> statement-breakpoint
-- A TRUNCATE of a synced table would wipe the rows on the server and on every
-- connected tablet: inspection evidence gone everywhere. Refuse it outright;
-- soft-delete instead (deleted_at). Fires for superusers too.
CREATE FUNCTION refuse_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'TRUNCATE is not allowed on %: tablets sync this table. Soft-delete rows instead.', TG_TABLE_NAME;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON work_orders FOR EACH STATEMENT EXECUTE FUNCTION refuse_truncate();
--> statement-breakpoint
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON work_order_techs FOR EACH STATEMENT EXECUTE FUNCTION refuse_truncate();
--> statement-breakpoint
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON sites FOR EACH STATEMENT EXECUTE FUNCTION refuse_truncate();
--> statement-breakpoint
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON wo_disciplines FOR EACH STATEMENT EXECUTE FUNCTION refuse_truncate();
--> statement-breakpoint
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON devices FOR EACH STATEMENT EXECUTE FUNCTION refuse_truncate();
--> statement-breakpoint
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON inspections FOR EACH STATEMENT EXECUTE FUNCTION refuse_truncate();
--> statement-breakpoint
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON answers FOR EACH STATEMENT EXECUTE FUNCTION refuse_truncate();
--> statement-breakpoint
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON device_results FOR EACH STATEMENT EXECUTE FUNCTION refuse_truncate();
--> statement-breakpoint
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON deficiencies FOR EACH STATEMENT EXECUTE FUNCTION refuse_truncate();
--> statement-breakpoint
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON photos FOR EACH STATEMENT EXECUTE FUNCTION refuse_truncate();
