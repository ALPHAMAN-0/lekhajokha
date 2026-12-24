-- Lekhajokha: first schema.
--
-- Every shop owner sees only their own shop. Row Level Security enforces that
-- on every table. The app writes ledger data through the three functions at
-- the end, which add the newest-edit-wins rule and the history of replaced
-- versions. Changes are numbered per shop (server_seq) so a device can ask
-- "what changed after number N" and never miss a row.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  phone text not null default '' check (char_length(phone) <= 20),
  created_at timestamptz not null default now() check (isfinite(created_at)),
  edited_ms bigint not null default 0,
  deleted_at timestamptz check (deleted_at is null or isfinite(deleted_at))
);
create index shops_owner_idx on public.shops (owner_id);

-- The last change number handed out for each shop. Only the trigger below touches it.
create table private.shop_seq (
  shop_id uuid primary key references public.shops (id) on delete cascade,
  last_seq bigint not null default 0
);
alter table private.shop_seq enable row level security;

create table public.parties (
  shop_id uuid not null references public.shops (id) on delete cascade,
  id uuid not null,
  type text not null check (type in ('customer', 'supplier')),
  name text not null check (char_length(name) between 1 and 80),
  phone text not null default '' check (char_length(phone) <= 20),
  note text not null default '' check (char_length(note) <= 500),
  created_at timestamptz not null default now() check (isfinite(created_at)),
  edited_ms bigint not null check (edited_ms > 0),
  deleted_at timestamptz check (deleted_at is null or isfinite(deleted_at)),
  server_seq bigint not null,
  primary key (shop_id, id)
);
create index parties_seq_idx on public.parties (shop_id, server_seq);

create table public.ledger_entries (
  shop_id uuid not null references public.shops (id) on delete cascade,
  id uuid not null,
  party_id uuid not null,
  direction text not null check (direction in ('gave', 'got')),
  amount_poisha bigint not null check (amount_poisha between 1 and 1000000000000),
  entry_date date not null check (entry_date between date '2000-01-01' and date '2100-12-31'),
  note text not null default '' check (char_length(note) <= 500),
  created_at timestamptz not null default now() check (isfinite(created_at)),
  edited_ms bigint not null check (edited_ms > 0),
  deleted_at timestamptz check (deleted_at is null or isfinite(deleted_at)),
  server_seq bigint not null,
  primary key (shop_id, id),
  -- The party must belong to the same shop. A foreign key is checked without
  -- Row Level Security, so this is what stops an entry pointing at another shop.
  foreign key (shop_id, party_id) references public.parties (shop_id, id) on delete cascade
);
create index ledger_entries_seq_idx on public.ledger_entries (shop_id, server_seq);
create index ledger_entries_party_idx on public.ledger_entries (shop_id, party_id);

create table public.cash_entries (
  shop_id uuid not null references public.shops (id) on delete cascade,
  id uuid not null,
  direction text not null check (direction in ('in', 'out')),
  amount_poisha bigint not null check (amount_poisha between 1 and 1000000000000),
  category text not null default '' check (char_length(category) <= 40),
  note text not null default '' check (char_length(note) <= 500),
  entry_date date not null check (entry_date between date '2000-01-01' and date '2100-12-31'),
  created_at timestamptz not null default now() check (isfinite(created_at)),
  edited_ms bigint not null check (edited_ms > 0),
  deleted_at timestamptz check (deleted_at is null or isfinite(deleted_at)),
  server_seq bigint not null,
  primary key (shop_id, id)
);
create index cash_entries_seq_idx on public.cash_entries (shop_id, server_seq);

-- When two devices edit the same row, the newer edit wins. The version that
-- lost is kept here so nothing is silently thrown away.
create table public.row_history (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops (id) on delete cascade,
  table_name text not null check (table_name in ('parties', 'ledger_entries', 'cash_entries')),
  row_id uuid not null,
  old_row jsonb not null,
  reason text not null check (reason in ('replaced', 'lost')),
  at timestamptz not null default now()
);
create index row_history_shop_idx on public.row_history (shop_id, at);

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- Gives each inserted or updated row the shop's next change number. The counter
-- row stays locked until the transaction commits, so numbers become visible in
-- the same order they were handed out and a reader can never skip one.
create function private.assign_server_seq()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.shop_seq as s (shop_id, last_seq)
  values (new.shop_id, 1)
  on conflict (shop_id) do update set last_seq = s.last_seq + 1
  returning s.last_seq into new.server_seq;
  return new;
end;
$$;

create trigger parties_seq before insert or update on public.parties
  for each row execute function private.assign_server_seq();
create trigger ledger_entries_seq before insert or update on public.ledger_entries
  for each row execute function private.assign_server_seq();
create trigger cash_entries_seq before insert or update on public.cash_entries
  for each row execute function private.assign_server_seq();

-- A device with a wrong clock must not be able to stamp an edit in the future
-- and so win every later conflict. A missing edit time is left missing, so the
-- not-null rule refuses the row instead of it being treated as "now".
create function private.clamp_edited_ms()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.edited_ms is not null then
    new.edited_ms := least(new.edited_ms, (extract(epoch from clock_timestamp()) * 1000)::bigint);
  end if;
  return new;
end;
$$;

create trigger shops_clamp before insert or update on public.shops
  for each row execute function private.clamp_edited_ms();
create trigger parties_clamp before insert or update on public.parties
  for each row execute function private.clamp_edited_ms();
create trigger ledger_entries_clamp before insert or update on public.ledger_entries
  for each row execute function private.clamp_edited_ms();
create trigger cash_entries_clamp before insert or update on public.cash_entries
  for each row execute function private.clamp_edited_ms();

-- ---------------------------------------------------------------------------
-- Row Level Security: an account reaches only the shops it owns
-- ---------------------------------------------------------------------------

alter table public.shops enable row level security;
alter table public.parties enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.cash_entries enable row level security;
alter table public.row_history enable row level security;

create policy shops_select on public.shops for select to authenticated
  using (owner_id = (select auth.uid()));
create policy shops_insert on public.shops for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy shops_update on public.shops for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy parties_select on public.parties for select to authenticated
  using (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())));
create policy parties_insert on public.parties for insert to authenticated
  with check (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())));
create policy parties_update on public.parties for update to authenticated
  using (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())))
  with check (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())));

create policy ledger_entries_select on public.ledger_entries for select to authenticated
  using (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())));
create policy ledger_entries_insert on public.ledger_entries for insert to authenticated
  with check (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())));
create policy ledger_entries_update on public.ledger_entries for update to authenticated
  using (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())))
  with check (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())));

create policy cash_entries_select on public.cash_entries for select to authenticated
  using (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())));
create policy cash_entries_insert on public.cash_entries for insert to authenticated
  with check (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())));
create policy cash_entries_update on public.cash_entries for update to authenticated
  using (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())))
  with check (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())));

create policy row_history_select on public.row_history for select to authenticated
  using (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())));
create policy row_history_insert on public.row_history for insert to authenticated
  with check (shop_id in (select s.id from public.shops s where s.owner_id = (select auth.uid())));

-- Privileges. Nobody may delete: a delete is an edit that sets deleted_at.
-- Visitors who are not logged in get nothing at all.
revoke all on public.shops, public.parties, public.ledger_entries, public.cash_entries, public.row_history
  from public, anon, authenticated;
grant select, insert, update on public.shops, public.parties, public.ledger_entries, public.cash_entries
  to authenticated;
grant select, insert on public.row_history to authenticated;
-- The history table's id counter needs no direct access: inserts use it on their own.
revoke all on sequence public.row_history_id_seq from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Functions the app calls
-- ---------------------------------------------------------------------------

-- Returns the account's shop, creating it on first login. The lock makes sure
-- two devices logging in at the same moment cannot create two shops.
create function public.ensure_shop(p_name text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_shop public.shops;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('lk:user:' || v_uid::text, 0));

  select * into v_shop
  from public.shops s
  where s.owner_id = v_uid and s.deleted_at is null
  order by s.created_at
  limit 1;

  if not found then
    if char_length(v_name) < 1 then
      raise exception 'shop name is required' using errcode = '22023';
    end if;
    insert into public.shops (owner_id, name, edited_ms)
    values (v_uid, left(v_name, 80), (extract(epoch from clock_timestamp()) * 1000)::bigint)
    returning * into v_shop;
  end if;

  return to_jsonb(v_shop) - 'owner_id';
end;
$$;

-- Takes a batch of changed rows from one device. For each row the newer edit
-- wins; the answer says, row by row, whether it was applied, lost to a newer
-- version (which is sent back), or rejected. One bad row never blocks the rest.
create function public.push_changes(p_shop uuid, p_rows jsonb)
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
      -- A deadlock, a lock timeout or a server that is out of resources is not the row's
      -- fault. Fail the whole push so the device simply tries again later.
      if left(sqlstate, 2) in ('40', '53', '55', '58') then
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

-- Returns the rows of one shop that changed after change number p_after, a page
-- at a time, all read from one snapshot.
create function public.pull_changes(p_shop uuid, p_after bigint, p_limit integer default 500)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 1000);
  v_after bigint := greatest(coalesce(p_after, 0), 0);
  v_rows jsonb;
  v_next bigint;
  v_found integer;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if not exists (
    select 1 from public.shops s where s.id = p_shop and s.owner_id = v_uid and s.deleted_at is null
  ) then
    raise exception 'shop not found' using errcode = '42501';
  end if;

  with changed as (
    -- Each table gives at most one page of its own, read in index order, so a big
    -- shop is never sorted in full just to return the next page.
    (select 'parties'::text as tbl, t.server_seq, to_jsonb(t) as doc
     from public.parties t where t.shop_id = p_shop and t.server_seq > v_after
     order by t.server_seq limit v_limit + 1)
    union all
    (select 'ledger_entries', t.server_seq, to_jsonb(t)
     from public.ledger_entries t where t.shop_id = p_shop and t.server_seq > v_after
     order by t.server_seq limit v_limit + 1)
    union all
    (select 'cash_entries', t.server_seq, to_jsonb(t)
     from public.cash_entries t where t.shop_id = p_shop and t.server_seq > v_after
     order by t.server_seq limit v_limit + 1)
  ),
  page as (
    select * from changed order by server_seq limit v_limit + 1
  ),
  kept as (
    select * from page order by server_seq limit v_limit
  )
  select
    coalesce(jsonb_agg(jsonb_build_object('table', k.tbl, 'row', k.doc) order by k.server_seq), '[]'::jsonb),
    coalesce(max(k.server_seq), v_after),
    (select count(*) from page)
  into v_rows, v_next, v_found
  from kept k;

  return jsonb_build_object(
    'rows', v_rows,
    'next', v_next,
    'has_more', v_found > v_limit,
    'server_time', (extract(epoch from clock_timestamp()) * 1000)::bigint,
    'min_client', 1
  );
end;
$$;

revoke all on function public.ensure_shop(text) from public, anon;
revoke all on function public.push_changes(uuid, jsonb) from public, anon;
revoke all on function public.pull_changes(uuid, bigint, integer) from public, anon;
grant execute on function public.ensure_shop(text) to authenticated;
grant execute on function public.push_changes(uuid, jsonb) to authenticated;
grant execute on function public.pull_changes(uuid, bigint, integer) to authenticated;
