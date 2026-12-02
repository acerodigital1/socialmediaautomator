-- Corrections by the technician: an approver sends a post back to the tech who took the photo
-- (new photo, or wrong service/city). The value is added in its own migration so the functions
-- in 000009 can use it.
alter type public.post_status add value if not exists 'needs_fix' after 'pending_approval';

alter table public.posts
  add column fix_note text,
  add column fix_requested_at timestamptz;

comment on column public.posts.fix_note is 'What the approver asked the technician to fix (while status = needs_fix).';
