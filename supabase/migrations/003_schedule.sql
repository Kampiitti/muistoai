create extension if not exists pg_cron;
select cron.schedule('muisto-purge-expired','23 2 * * *','select public.purge_expired()');
