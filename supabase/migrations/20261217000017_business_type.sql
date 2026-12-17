-- D92: what kind of business a client is, for the AI prompts (captions, calendar, pictures).
-- Null keeps the original wording: "a local home-services business".
alter table public.clients
  add column if not exists business_type text
    check (business_type is null or char_length(business_type) between 3 and 120);
