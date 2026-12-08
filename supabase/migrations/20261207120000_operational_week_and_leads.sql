create unique index finance_import_google_row_once
  on public.finance_import_rows (organization_id,branch_id,source_sheet,source_row)
  where review_status='IMPORTED' and source_sheet like 'Google Sheets:%';

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid() references public.profiles(id),
  name text not null check (length(trim(name)) between 1 and 120),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  source text not null check (source in ('whatsapp','instagram','website','phone','walk_in','other')),
  contacted_at timestamptz,
  booked_at timestamptz,
  attended_at timestamptz,
  closed_at timestamptz,
  next_contact_on date,
  foreign key (organization_id, branch_id) references public.branches(organization_id,id),
  check (booked_at is null or contacted_at between created_at and booked_at),
  check (attended_at is null or booked_at between created_at and attended_at),
  check (contacted_at is null or contacted_at >= created_at),
  check (booked_at is null or contacted_at is not null),
  check (attended_at is null or booked_at is not null)
);
create index leads_branch_cohort_idx on public.leads (organization_id,branch_id,created_at desc,id desc);
create unique index leads_one_open_phone on public.leads (organization_id,branch_id,phone)
  where closed_at is null and attended_at is null;
alter table public.leads enable row level security;
revoke all on public.leads from public, anon, authenticated;
grant select on public.leads to authenticated;
grant insert (organization_id,branch_id,name,phone,source,next_contact_on) on public.leads to authenticated;
grant update (contacted_at,booked_at,attended_at,closed_at,next_contact_on) on public.leads to authenticated;
create policy leads_branch_access on public.leads for all to authenticated
  using (app_private.assurance_allowed() and app_private.can_operate_branch(organization_id,branch_id))
  with check (app_private.assurance_allowed() and app_private.can_operate_branch(organization_id,branch_id));

create table public.weekly_finance_reviews (
  organization_id uuid not null,
  branch_id uuid not null,
  week_start date not null check (extract(isodow from week_start)=1),
  reviewed_at timestamptz not null default now(),
  reviewed_by uuid not null references public.profiles(id),
  snapshot jsonb not null,
  primary key (organization_id,branch_id,week_start,reviewed_at),
  foreign key (organization_id,branch_id) references public.branches(organization_id,id)
);
alter table public.weekly_finance_reviews enable row level security;
revoke all on public.weekly_finance_reviews from public, anon, authenticated;
grant select on public.weekly_finance_reviews to authenticated;
create policy weekly_finance_read on public.weekly_finance_reviews for select to authenticated
  using (app_private.assurance_allowed() and app_private.finance_access(organization_id,branch_id,'report'));

create function app_private.read_finance_week(p_org uuid,p_branch uuid,p_from date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  tz text;
  lo timestamptz;
  hi timestamptz;
  latest jsonb;
  registers jsonb;
  outstanding jsonb;
begin
  if not app_private.assurance_allowed()
    or not app_private.finance_access(p_org,p_branch,'report')
    or not app_private.can_access_branch(p_org,p_branch) then
    raise exception 'forbidden' using errcode='42501';
  end if;
  if p_from is null or extract(isodow from p_from)<>1 then
    raise exception 'invalid_week' using errcode='22023';
  end if;
  select timezone into strict tz from public.branches where organization_id=p_org and id=p_branch;
  lo := p_from::timestamp at time zone tz;
  hi := (p_from+7)::timestamp at time zone tz;
  select jsonb_build_object('reviewed_at',r.reviewed_at,'snapshot',r.snapshot) into latest
    from public.weekly_finance_reviews r
    where r.organization_id=p_org and r.branch_id=p_branch and r.week_start=p_from
    order by r.reviewed_at desc limit 1;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'local_date',s.local_date,'status',s.status,'expected_cash_minor',s.expected_cash_minor,
    'actual_cash_minor',s.actual_cash_minor,'difference_minor',s.difference_minor
  ) order by s.local_date,s.opened_at,s.id),'[]'::jsonb) into registers
    from public.cash_sessions s
    where s.organization_id=p_org and s.branch_id=p_branch and s.local_date between p_from and p_from+6;
  select jsonb_build_object('count',count(*),'gross_pending_minor',coalesce(sum(remaining),0)) into outstanding
    from (
      select p.amount_minor-coalesce((
        select sum(r.amount_minor) from public.payments r
        where r.organization_id=p_org and r.branch_id=p_branch and r.reversal_of_id=p.id and r.direction=-1
      ),0) remaining
      from public.payments p
      where p.organization_id=p_org and p.branch_id=p_branch
        and p.occurred_at>=lo and p.occurred_at<hi and p.direction=1 and p.method_type_snapshot='card'
        and not exists (
          select 1 from public.payment_reconciliations r
          where r.organization_id=p_org and r.branch_id=p_branch and r.payment_id=p.id
        )
    ) amounts where remaining>0;
  return app_private.exact_financial_json(jsonb_build_object(
    'ledger',app_private.finance_daybook(p_org,p_branch,p_from,p_from+6,15,0,''),
    'review',latest,'cash',registers,'cards',outstanding
  ));
end;
$$;
create function public.read_finance_week(p_org uuid,p_branch uuid,p_from date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select app_private.read_finance_week($1,$2,$3);
$$;
revoke all on function app_private.read_finance_week(uuid,uuid,date),
  public.read_finance_week(uuid,uuid,date) from public, anon, authenticated, service_role;
grant execute on function app_private.read_finance_week(uuid,uuid,date),
  public.read_finance_week(uuid,uuid,date) to authenticated;

create function app_private.review_finance_week(p_org uuid,p_branch uuid,p_from date,p_expected jsonb)
returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  ledger jsonb;
  current_totals jsonb;
  reviewer uuid := app_private.current_profile();
  local_today date;
  saved public.weekly_finance_reviews;
begin
  if reviewer is null or not app_private.assurance_allowed()
    or not app_private.finance_access(p_org,p_branch,'report')
    or not app_private.can_access_branch(p_org,p_branch) then
    raise exception 'forbidden' using errcode='42501';
  end if;
  select (now() at time zone b.timezone)::date into local_today
    from public.branches b where b.organization_id=p_org and b.id=p_branch;
  if p_from is null or extract(isodow from p_from)<>1 or p_from+6>=local_today then
    raise exception 'week_not_finished' using errcode='22023';
  end if;
  perform app_private.lock_organization(p_org);
  ledger := app_private.exact_financial_json(app_private.finance_daybook(p_org,p_branch,p_from,p_from+6,1,0,''));
  current_totals := jsonb_build_object('totals',ledger->'totals','methods',ledger->'methods');
  if p_expected is distinct from current_totals then
    raise exception 'week_movement_changed' using errcode='40001';
  end if;
  select * into saved from public.weekly_finance_reviews
    where organization_id=p_org and branch_id=p_branch and week_start=p_from
    order by reviewed_at desc limit 1;
  if found and saved.snapshot=current_totals then return to_jsonb(saved); end if;
  insert into public.weekly_finance_reviews (organization_id,branch_id,week_start,reviewed_by,snapshot)
    values (p_org,p_branch,p_from,reviewer,current_totals)
    returning * into saved;
  return to_jsonb(saved);
end;
$$;
create function public.review_finance_week(p_org uuid,p_branch uuid,p_from date,p_expected jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select app_private.review_finance_week($1,$2,$3,$4);
$$;
revoke all on function app_private.review_finance_week(uuid,uuid,date,jsonb),
  public.review_finance_week(uuid,uuid,date,jsonb) from public, anon, authenticated, service_role;
grant execute on function app_private.review_finance_week(uuid,uuid,date,jsonb),
  public.review_finance_week(uuid,uuid,date,jsonb) to authenticated;
