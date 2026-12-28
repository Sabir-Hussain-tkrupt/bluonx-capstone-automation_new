-- Exact row count for every table in the public schema, plus auth users and
-- storage file records. Run against the source database and the restored copy;
-- the two outputs must be identical.
select 'public.' || table_name as table_name,
       (xpath('/row/c/text()',
              query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text::bigint as row_count
from information_schema.tables
where table_schema = 'public' and table_type = 'BASE TABLE'
union all select 'auth.users', count(*) from auth.users
union all select 'storage.objects', count(*) from storage.objects
order by 1;
