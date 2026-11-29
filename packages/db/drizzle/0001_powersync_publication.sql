-- PowerSync streams changes to tablets from this publication (ADR 0002).
-- This migration owns it: never create or alter it by hand on any server.
-- Tables are named, not FOR ALL TABLES: that needs a superuser, and a new
-- table should only reach tablets once someone adds it here on purpose.
-- Every table a tablet uploads must be listed, or PowerSync deletes the
-- tablet's own rows after upload. Which rows a tablet receives is decided by
-- infra/powersync/sync-config.yaml.
-- No truncate: a reseed must not wipe every connected tablet's copy.
CREATE PUBLICATION powersync FOR TABLE
  work_orders,
  work_order_techs,
  sites,
  wo_disciplines,
  devices,
  inspections,
  answers,
  device_results,
  deficiencies,
  photos
  WITH (publish = 'insert, update, delete');
