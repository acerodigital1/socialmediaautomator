-- AI picture style per client (DECISIONS D91).
--   image_instructions : what the admin wants in (or out of) the AI pictures. Wins over the learned style.
--   visual_style       : a short style guide the AI learns each month from the client's recent
--                        Facebook/Instagram pictures (weighted by likes) and approved posts.
alter table public.clients
  add column image_instructions text check (length(image_instructions) <= 1500),
  add column visual_style text check (length(visual_style) <= 2000),
  add column visual_style_at timestamptz,
  add column visual_style_sources jsonb not null default '{}'::jsonb;

comment on column public.clients.visual_style is
  'AI-learned picture style guide (D91), refreshed monthly from social posts and approvals.';
