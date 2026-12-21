-- Arkiv over afsluttede vægtfaser. settings holder altid den aktive fase.
create table if not exists public.weight_phases (
  id bigserial primary key,
  name text not null,
  start_date date not null,
  end_date date not null,
  start_weight numeric(5,2) not null,
  goal_weight numeric(5,2) not null,
  end_weight numeric(5,2),
  note text,
  created_at timestamptz not null default now()
);
alter table public.weight_phases enable row level security;
insert into public.weight_phases (name,start_date,end_date,start_weight,goal_weight,end_weight,note)
values ('Fase 1: 63,5 kg','2026-09-10','2026-12-18',67.59,63.50,63.77,
 'Afsluttet 21/12-2026. Slutvægt = 7-dages trend 18/12 (morgen 63,87). Tabt ca. 3,8 kg på 100 dage.');

-- Ny fase (kørt som data-opdatering 21/12-2026):
-- update settings set start_weight=63.80, start_date='2026-12-21', kur_start_date='2026-12-21',
--   kur_end_date='2027-03-30', kur_days=100, goal_weight=60, realistic_goal=60, kur_basis_weight=60,
--   goal_date='2027-03-30', next_phase_goal=null, line_adj_date=null, line_adj_weight=null, line_adj_note=null
-- where id=1;
