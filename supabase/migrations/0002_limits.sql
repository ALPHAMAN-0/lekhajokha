-- Lekhajokha: second step. Run this after 0001_init.sql. It is safe to run twice,
-- until 0003_favorite.sql has been run. After that it refuses to run (see below).
--
-- 1. A fault of the server is no longer answered as "this row is refused".
-- 2. A pushed row has a size limit, and so has a row of the history.
-- 3. An account can have only one live shop, whichever way the shop is written.

-- 0003_favorite.sql replaces push_changes again. Running this file after it
-- would quietly put the older function back, and stars set in the app would no
-- longer be saved. So it stops here instead.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'parties' and column_name = 'favorite') then
    raise exception '0003_favorite.sql has already been run: do not run 0002_limits.sql again';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1 and 2: sending changes
-- ---------------------------------------------------------------------------

create or replace function public.push_changes(p_shop uuid, p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_item jsonb;
  v_table text;
  v_row jsonb;
  v_id uuid;
  v_edited bigint;
  v_deleted timestamptz;
  v_created timestamptz;
  v_old jsonb;
  v_old_ms bigint;
  v_new jsonb;
  v_status text;
  v_results jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not exists (
    select 1 from public.shops s where s.id = p_shop and s.owner_id = v_uid and s.deleted_at is null
  ) then
    raise exception 'shop not found' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) > 200 then
    raise exception 'too many rows in one batch' using errcode = '22023';
  end if;

  -- One push per shop at a time. This rules out deadlocks between two devices.
  perform pg_advisory_xact_lock(hashtextextended('lk:shop:' || p_shop::text, 0));

  for v_item in select value from jsonb_array_elements(p_rows) loop
    v_table := v_item ->> 'table';
    v_row := v_item -> 'row';
    v_old := null;
    v_old_ms := null;
    v_new := null;
    v_status := null;

    begin
      -- A row from the app is a few kilobytes at most. Anything larger did not come from the
      -- app, and none of it is kept: not in the tables, not in the history of lost edits.
      if octet_length(v_row::text) > 6000 then
        raise exception 'row is too large';
      end if;

      v_id := (v_row ->> 'id')::uuid;
      v_edited := (v_row ->> 'edited_ms')::bigint;
      v_deleted := (v_row ->> 'deleted_at')::timestamptz;
      v_created := (v_row ->> 'created_at')::timestamptz;
      -- Checked before the clamp: least() skips a missing value, which would turn "no edit time" into "now".
      if v_id is null or v_edited is null or v_edited < 1 then
        raise exception 'id and edited_ms are required';
      end if;
      v_edited := least(v_edited, v_now_ms);
      -- The creation time is only for display. A device with a broken clock gets the server's time.
      if v_created is null or not isfinite(v_created)
         or v_created < timestamptz '2000-01-01' or v_created > now() + interval '1 day' then
        v_created := now();
      end if;

      if v_table = 'parties' then
        select to_jsonb(t), t.edited_ms into v_old, v_old_ms
        from public.parties t where t.shop_id = p_shop and t.id = v_id for update;

        if v_old is null then
          insert into public.parties as t (shop_id, id, type, name, phone, note, created_at, edited_ms, deleted_at, server_seq)
          values (p_shop, v_id, v_row ->> 'type', v_row ->> 'name', coalesce(v_row ->> 'phone', ''),
                  coalesce(v_row ->> 'note', ''), v_created, v_edited, v_deleted, 0)
          returning to_jsonb(t) into v_new;
          v_status := 'applied';
        elsif v_edited > v_old_ms then
          update public.parties t
          set type = v_row ->> 'type', name = v_row ->> 'name', phone = coalesce(v_row ->> 'phone', ''),
              note = coalesce(v_row ->> 'note', ''), edited_ms = v_edited, deleted_at = v_deleted
          where t.shop_id = p_shop and t.id = v_id
          returning to_jsonb(t) into v_new;
          v_status := 'replaced';
        end if;

      elsif v_table = 'ledger_entries' then
        select to_jsonb(t), t.edited_ms into v_old, v_old_ms
        from public.ledger_entries t where t.shop_id = p_shop and t.id = v_id for update;

        if v_old is null then
          insert into public.ledger_entries as t (shop_id, id, party_id, direction, amount_poisha, entry_date, note, created_at, edited_ms, deleted_at, server_seq)
          values (p_shop, v_id, (v_row ->> 'party_id')::uuid, v_row ->> 'direction', (v_row ->> 'amount_poisha')::bigint,
                  (v_row ->> 'entry_date')::date, coalesce(v_row ->> 'note', ''), v_created, v_edited, v_deleted, 0)
          returning to_jsonb(t) into v_new;
          v_status := 'applied';
        elsif v_edited > v_old_ms then
          update public.ledger_entries t
          set party_id = (v_row ->> 'party_id')::uuid, direction = v_row ->> 'direction',
              amount_poisha = (v_row ->> 'amount_poisha')::bigint, entry_date = (v_row ->> 'entry_date')::date,
              note = coalesce(v_row ->> 'note', ''), edited_ms = v_edited, deleted_at = v_deleted
          where t.shop_id = p_shop and t.id = v_id
          returning to_jsonb(t) into v_new;
          v_status := 'replaced';
        end if;

      elsif v_table = 'cash_entries' then
        select to_jsonb(t), t.edited_ms into v_old, v_old_ms
        from public.cash_entries t where t.shop_id = p_shop and t.id = v_id for update;

        if v_old is null then
          insert into public.cash_entries as t (shop_id, id, direction, amount_poisha, category, note, entry_date, created_at, edited_ms, deleted_at, server_seq)
          values (p_shop, v_id, v_row ->> 'direction', (v_row ->> 'amount_poisha')::bigint, coalesce(v_row ->> 'category', ''),
                  coalesce(v_row ->> 'note', ''), (v_row ->> 'entry_date')::date, v_created, v_edited, v_deleted, 0)
          returning to_jsonb(t) into v_new;
          v_status := 'applied';
        elsif v_edited > v_old_ms then
          update public.cash_entries t
          set direction = v_row ->> 'direction', amount_poisha = (v_row ->> 'amount_poisha')::bigint,
              category = coalesce(v_row ->> 'category', ''), note = coalesce(v_row ->> 'note', ''),
              entry_date = (v_row ->> 'entry_date')::date, edited_ms = v_edited, deleted_at = v_deleted
          where t.shop_id = p_shop and t.id = v_id
          returning to_jsonb(t) into v_new;
          v_status := 'replaced';
        end if;

      else
        raise exception 'unknown table %', coalesce(v_table, '(none)');
      end if;

      if v_status = 'replaced' then
        -- The server had an older version: keep it in the history, then report success.
        insert into public.row_history (shop_id, table_name, row_id, old_row, reason)
        values (p_shop, v_table, v_id, v_old, 'replaced');
        v_status := 'applied';
      elsif v_status is null and v_edited = v_old_ms
            and v_old @> (v_row - '{shop_id,created_at,edited_ms,deleted_at,server_seq}'::text[])
            and (v_old ->> 'deleted_at')::timestamptz is not distinct from v_deleted then
        -- The same edit sent twice (a retry after a dropped connection). Nothing to do.
        v_status := 'applied';
        v_new := v_old;
      elsif v_status is null then
        -- The server already has a newer edit, or a different edit with the very same
        -- time (the server's copy stays). Keep the device's version in the history.
        insert into public.row_history (shop_id, table_name, row_id, old_row, reason)
        values (p_shop, v_table, v_id, v_row, 'lost');
        v_status := 'lost';
        v_new := v_old;
      end if;

      v_results := v_results || jsonb_build_array(
        jsonb_build_object('table', v_table, 'id', v_id, 'status', v_status, 'row', v_new)
      );
    exception when others then
      -- Only a fault of the row itself is answered row by row: bad data (class 22), a broken
      -- rule of its table (class 23), or a refusal raised above (P0001). Anything else is not
      -- the row's fault: a deadlock, a server that is out of resources or in read-only mode,
      -- a missing permission, a mistake in this function. Then the whole push fails, the
      -- device keeps its rows waiting and tries again later. Answering "rejected" for such
      -- a fault would mark good entries as refused, and they would stop syncing.
      if left(sqlstate, 2) not in ('22', '23') and sqlstate <> 'P0001' then
        raise;
      end if;
      v_results := v_results || jsonb_build_array(
        jsonb_build_object('table', v_table, 'id', v_row ->> 'id', 'status', 'rejected', 'error', sqlerrm)
      );
    end;
  end loop;

  return jsonb_build_object('results', v_results, 'server_time', v_now_ms, 'min_client', 1);
end;
$$;

-- The history keeps whole rows as JSON. Without a limit one request could store
-- megabytes there. "not valid" leaves rows already in the table alone.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'row_history_old_row_size' and conrelid = 'public.row_history'::regclass) then
    alter table public.row_history
      add constraint row_history_old_row_size check (octet_length(old_row::text) <= 8000) not valid;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3: one live shop for each account
-- ---------------------------------------------------------------------------

-- ensure_shop already returns the shop an account has. This index makes the
-- database itself refuse a second one, also for a row written straight into the
-- table. It is skipped, with a notice, if some account already has two.
do $$
begin
  if exists (select 1 from public.shops where deleted_at is null group by owner_id having count(*) > 1) then
    raise notice 'Some account has more than one live shop. The index shops_one_live_per_owner was not created.';
  else
    create unique index if not exists shops_one_live_per_owner on public.shops (owner_id) where deleted_at is null;
  end if;
end;
$$;
