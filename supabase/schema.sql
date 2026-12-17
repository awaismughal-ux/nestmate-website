-- NestMate Student Housing App - Supabase PostgreSQL Schema & Seed Data

create extension if not exists pgcrypto;

-- 1. Listings
create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  title text not null,
  address text not null,
  university text not null default 'UC Berkeley',
  monthly_rent integer not null,
  suite_base_rent integer not null default 64000,
  walk_minutes integer not null default 5,
  walk_label text not null,
  room_types text[] not null default array['Shared suite'],
  amenities text[] not null default array['wifi'],
  gender_policy text not null default 'all',
  rating numeric(2,1) not null default 4.8,
  review_count integer not null default 12,
  views_count integer not null default 0,
  inquiries_count integer not null default 0,
  status text not null default 'Active',
  image_path text not null default 'images/hostel_elmwood.jpg',
  owner_name text not null default 'Clara Vance',
  created_at timestamptz not null default now()
);

-- 2. Roommate Profiles
create table if not exists public.roommates (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  major_year text not null,
  campus text not null default 'UC Berkeley',
  gender text not null,
  budget integer not null,
  compatibility integer not null,
  bio text not null,
  tags text[] not null default '{}',
  avatar_path text not null,
  status text not null default 'suggested',
  created_at timestamptz not null default now()
);

-- 3. Visit Requests
create table if not exists public.visit_requests (
  id uuid primary key default gen_random_uuid(),
  listing_slug text not null,
  listing_title text not null,
  student_name text not null default 'Maya Lin',
  scheduled_for text not null,
  tour_format text not null default 'In-person tour',
  status text not null default 'Pending',
  created_at timestamptz not null default now()
);

-- 4. Messages & Owner Inquiries
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_name text not null,
  recipient_name text not null,
  listing_title text not null,
  body text not null,
  replied boolean not null default false,
  reply_text text,
  created_at timestamptz not null default now()
);

-- 5. Rent Splitting Expenses
create table if not exists public.rent_expenses (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  amount integer not null,
  paid_by text not null default 'Maya',
  split_mode text not null default 'equal',
  note text not null default 'Added via Rent Split',
  created_at timestamptz not null default now()
);

-- 6. Flatmate Shares
create table if not exists public.flatmate_shares (
  id uuid primary key default gen_random_uuid(),
  flatmate_name text unique not null,
  share_amount integer not null,
  due_date text not null default 'Dec 5, 2026',
  status text not null default 'Pending',
  created_at timestamptz not null default now()
);

-- 7. Saved Listings
create table if not exists public.saved_listings (
  listing_slug text primary key,
  created_at timestamptz not null default now()
);

-- 8. Onboarding Profiles
create table if not exists public.onboarding_profiles (
  id uuid primary key default gen_random_uuid(),
  role text not null default 'student',
  full_name text not null,
  email text not null,
  university text not null default 'UC Berkeley',
  department_year text,
  budget_range text,
  sleep_schedule text,
  cleanliness text,
  created_at timestamptz not null default now()
);

-- Enable Row Level Security
alter table public.listings enable row level security;
alter table public.roommates enable row level security;
alter table public.visit_requests enable row level security;
alter table public.messages enable row level security;
alter table public.rent_expenses enable row level security;
alter table public.flatmate_shares enable row level security;
alter table public.saved_listings enable row level security;
alter table public.onboarding_profiles enable row level security;

-- Policies (prototype-friendly open read/write for anon + authenticated)
do $$
declare
  t text;
begin
  foreach t in array array[
    'listings','roommates','visit_requests','messages',
    'rent_expenses','flatmate_shares','saved_listings','onboarding_profiles'
  ]
  loop
    execute format('drop policy if exists "Allow anon read %I" on public.%I', t, t);
    execute format('create policy "Allow anon read %I" on public.%I for select to anon, authenticated using (true)', t, t);
    execute format('drop policy if exists "Allow anon insert %I" on public.%I', t, t);
    execute format('create policy "Allow anon insert %I" on public.%I for insert to anon, authenticated with check (true)', t, t);
    execute format('drop policy if exists "Allow anon update %I" on public.%I', t, t);
    execute format('create policy "Allow anon update %I" on public.%I for update to anon, authenticated using (true) with check (true)', t, t);
    execute format('drop policy if exists "Allow anon delete %I" on public.%I', t, t);
    execute format('create policy "Allow anon delete %I" on public.%I for delete to anon, authenticated using (true)', t, t);
  end loop;
end $$;

-- Seed Listings
insert into public.listings (slug, title, address, university, monthly_rent, suite_base_rent, walk_minutes, walk_label, room_types, amenities, gender_policy, rating, review_count, views_count, inquiries_count, status, image_path, owner_name)
values
  ('elmwood', 'Elmwood Student Residence', '2418 Ridge Rd, Northside · 4 min walk to UC Berkeley North Gate', 'UC Berkeley', 32000, 64000, 4, '4 min walk to North Gate · Single & Shared', array['single','shared'], array['wifi','laundry','security','backup'], 'all', 4.9, 42, 1120, 16, 'Active', 'images/hostel_elmwood.jpg', 'Clara Vance'),
  ('alder', 'Alder Hall Shared Loft', '2210 Telegraph Ave · 6 min walk to Sather Gate', 'UC Berkeley', 24000, 48000, 6, '6 min walk to Sather Gate · Hostel Bed', array['hostel','shared'], array['wifi','mess','backup','security'], 'female', 4.8, 31, 640, 11, 'Active', 'images/hostel_alder.jpg', 'Clara Vance'),
  ('barrow', 'Barrow Courtyard Commons', '2540 Regent St, Southside · 3 min walk to Southside', 'UC Berkeley', 28000, 56000, 3, '3 min walk to Southside · Shared Suite', array['shared'], array['wifi','mess','ac','laundry','security'], 'all', 4.9, 58, 890, 14, 'Active', 'images/hostel_courtyard.jpg', 'Clara Vance'),
  ('cedar', 'Cedar Park Studios', '1890 Cedar St · 8 min walk to Engineering', 'UC Berkeley', 45000, 45000, 8, '8 min walk to Engineering · Single', array['single'], array['wifi','laundry','ac','security'], 'male', 4.7, 19, 410, 7, 'Active', 'images/hostel_cedar.jpg', 'Clara Vance'),
  ('telegraph-annex', 'Telegraph Annex', '2315 Telegraph Ave · 5 min walk to Sather Gate', 'UC Berkeley', 29000, 58000, 5, '5 min walk to Sather Gate · Shared Suite', array['shared'], array['wifi','laundry','security'], 'all', 4.6, 12, 492, 8, 'Pending', 'images/hostel_alder.jpg', 'Clara Vance'),
  ('durant-loft', 'Durant Studio Loft', '2440 Durant Ave · 6 min walk to Southside', 'UC Berkeley', 42000, 42000, 6, '6 min walk to Southside · Private Studio', array['single'], array['wifi','ac'], 'all', 4.4, 6, 230, 0, 'Rejected', 'images/hostel_cedar.jpg', 'Clara Vance')
on conflict (slug) do nothing;

-- Seed Roommates
insert into public.roommates (name, major_year, campus, gender, budget, compatibility, bio, tags, avatar_path, status)
values
  ('Priya Nair', 'Data Science · Grad', 'UC Berkeley', 'female', 30000, 94, 'Looking for a quiet twin or 2BR near North Gate. Cooks Indian meals on Sundays, keeps shared spaces spotless.', array['Early sleeper','Non-smoker','PKR 30,000/mo'], 'images/avatar_priya.jpg', 'requested'),
  ('Liam Chen', 'MechE · Junior', 'UC Berkeley', 'male', 32000, 89, 'Studies at Etcheverry Hall until 8 PM. Likes weekend climbing, clean kitchen, and splitting bulk groceries.', array['Tidy kitchen','No pets','PKR 32,000/mo'], 'images/avatar_liam.jpg', 'suggested'),
  ('Noah Patel', 'Computer Science · Senior', 'UC Berkeley', 'male', 32000, 86, 'Already touring Elmwood Residence Suite 2B. Looking for one flatmate to split rent and fiber internet.', array['Quiet hours','Morning runner','PKR 32,000/mo'], 'images/avatar_noah.jpg', 'suggested')
on conflict (name) do nothing;

-- Seed Visit Requests (only if table is empty)
insert into public.visit_requests (listing_slug, listing_title, student_name, scheduled_for, tour_format, status)
select 'elmwood', 'Elmwood Student Residence · Suite 2B', 'Maya Lin', 'Thursday, Dec 4 · 3:30 PM', 'In-person tour with Clara Vance', 'Confirmed'
where not exists (select 1 from public.visit_requests);

insert into public.visit_requests (listing_slug, listing_title, student_name, scheduled_for, tour_format, status)
select 'barrow', 'Barrow Courtyard Commons', 'Maya Lin', 'Saturday, Dec 6 · 11:00 AM', 'Video walkthrough', 'Pending'
where not exists (select 1 from public.visit_requests where listing_slug = 'barrow');

-- Seed Messages (only if empty)
insert into public.messages (sender_name, recipient_name, listing_title, body, replied)
select 'Clara Vance (Owner)', 'Maya Lin', 'Elmwood Suite 2B', 'Door code for Thursday''s tour is 4820#...', false
where not exists (select 1 from public.messages);

insert into public.messages (sender_name, recipient_name, listing_title, body, replied)
select 'Liam Chen', 'Clara Vance', 'Elmwood Suite 3A', 'Asked if 9-month spring-to-fall lease is available.', false
where not exists (select 1 from public.messages where sender_name = 'Liam Chen');

-- Seed Rent Expenses (only if empty)
insert into public.rent_expenses (category, amount, paid_by, split_mode, note)
select 'December Rent', 32000, 'Maya', 'equal', 'Paid on Dec 1, 2026'
where not exists (select 1 from public.rent_expenses);

insert into public.rent_expenses (category, amount, paid_by, split_mode, note)
select 'Fiber Internet', 3000, 'Priya', 'equal', 'Split equally · Nov 28, 2026'
where not exists (select 1 from public.rent_expenses where category = 'Fiber Internet');

insert into public.rent_expenses (category, amount, paid_by, split_mode, note)
select 'Trader Joe''s Groceries', 5400, 'Maya', 'equal', 'Awaiting Liam & Noah · Nov 25, 2026'
where not exists (select 1 from public.rent_expenses where category like 'Trader%');

-- Seed Flatmate Shares
insert into public.flatmate_shares (flatmate_name, share_amount, due_date, status)
values
  ('Maya Lin (You)', 38000, 'Dec 5, 2026', 'Paid'),
  ('Priya Nair', 38000, 'Dec 5, 2026', 'Paid'),
  ('Liam Chen', 38000, 'Dec 5, 2026', 'Pending'),
  ('Noah Patel', 38000, 'Dec 5, 2026', 'Pending')
on conflict (flatmate_name) do nothing;

-- Seed Saved Listings
insert into public.saved_listings (listing_slug)
values ('elmwood'), ('alder')
on conflict (listing_slug) do nothing;
