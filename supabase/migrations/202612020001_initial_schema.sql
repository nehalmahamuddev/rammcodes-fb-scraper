-- Initial schema for Page Auto Poster
create extension if not exists pgcrypto;

create table if not exists public.source_pages (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  url text not null,
  is_active boolean not null default true,
  last_scraped_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.target_pages (
  id uuid primary key default gen_random_uuid(),
  page_id text unique not null,
  name text not null,
  access_token text not null default '',
  token_status text not null default 'unverified',
  token_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.app_settings (
  id int primary key default 1 check (id = 1),
  admin_email text not null default 'nehalmahamud.dev@gmail.com',
  auto_publish boolean not null default false,
  caption_template_enabled boolean not null default false,
  caption_prefix text not null default '',
  caption_footer text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.source_posts (
  id uuid primary key default gen_random_uuid(),
  source_page_id uuid not null references public.source_pages(id) on delete cascade,
  fb_post_id text unique not null,
  post_url text not null,
  post_type text not null default 'Photo',
  caption text not null default '',
  original_image_urls jsonb not null default '[]'::jsonb,
  mirrored_image_urls jsonb not null default '[]'::jsonb,
  upload_timestamp bigint,
  uploaded_at timestamptz,
  views_count bigint,
  likes_count int not null default 0,
  comments_count int not null default 0,
  shares_count int not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  scraped_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_source_posts_uploaded_at on public.source_posts(uploaded_at desc);
create index if not exists idx_source_posts_likes on public.source_posts(likes_count desc);

create table if not exists public.publications (
  id uuid primary key default gen_random_uuid(),
  source_post_id uuid unique not null references public.source_posts(id) on delete cascade,
  target_page_id uuid references public.target_pages(id) on delete set null,
  status text not null default 'pending_review'
    check (status in ('imported', 'pending_review', 'approved', 'published', 'skipped', 'failed')),
  unsupported_media boolean not null default false,
  edited_caption text,
  scheduled_at timestamptz,
  published_at timestamptz,
  target_fb_post_id text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_publications_status on public.publications(status);
create index if not exists idx_publications_scheduled_at on public.publications(scheduled_at) where status = 'approved';

-- Helper function for single-admin RLS
create or replace function public.is_admin_user()
returns boolean
language sql
stable
as $$
  select coalesce((auth.jwt() ->> 'email') = 'nehalmahamud.dev@gmail.com', false);
$$;

alter table public.source_pages enable row level security;
alter table public.target_pages enable row level security;
alter table public.app_settings enable row level security;
alter table public.source_posts enable row level security;
alter table public.publications enable row level security;

drop policy if exists "admin_all_source_pages" on public.source_pages;
create policy "admin_all_source_pages" on public.source_pages
  for all to authenticated using (public.is_admin_user()) with check (public.is_admin_user());

drop policy if exists "admin_all_target_pages" on public.target_pages;
create policy "admin_all_target_pages" on public.target_pages
  for all to authenticated using (public.is_admin_user()) with check (public.is_admin_user());

drop policy if exists "admin_all_app_settings" on public.app_settings;
create policy "admin_all_app_settings" on public.app_settings
  for all to authenticated using (public.is_admin_user()) with check (public.is_admin_user());

drop policy if exists "admin_all_source_posts" on public.source_posts;
create policy "admin_all_source_posts" on public.source_posts
  for all to authenticated using (public.is_admin_user()) with check (public.is_admin_user());

drop policy if exists "admin_all_publications" on public.publications;
create policy "admin_all_publications" on public.publications
  for all to authenticated using (public.is_admin_user()) with check (public.is_admin_user());

-- Public storage bucket for mirrored Facebook media
insert into storage.buckets (id, name, public)
values ('post-media', 'post-media', true)
on conflict (id) do nothing;

drop policy if exists "public_read_post_media" on storage.objects;
create policy "public_read_post_media" on storage.objects
  for select to public using (bucket_id = 'post-media');

drop policy if exists "admin_write_post_media" on storage.objects;
create policy "admin_write_post_media" on storage.objects
  for all to authenticated using (bucket_id = 'post-media' and public.is_admin_user())
  with check (bucket_id = 'post-media' and public.is_admin_user());

-- Seed initial configuration
insert into public.source_pages (slug, name, url, is_active)
values ('rammcodes', 'RammCodes', 'https://www.facebook.com/rammcodes', true)
on conflict (slug) do nothing;

insert into public.target_pages (page_id, name, token_status)
values ('102482225840240', 'Ntech Solutions', 'needs_pages_manage_posts')
on conflict (page_id) do nothing;

insert into public.app_settings (id, admin_email, auto_publish)
values (1, 'nehalmahamud.dev@gmail.com', false)
on conflict (id) do nothing;
