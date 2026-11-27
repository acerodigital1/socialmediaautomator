-- Social Autopilot seed: pilot client Anytime Plumbing 365 (slug "atp").
-- Cities come from anytimeplumbing365.com/area (68 DFW cities). Phone, website, logo and brand
-- colours are set by scripts/set-client-brand.ts; templates by scripts/import-canva-template.ts.
-- Safe to run more than once.

insert into public.clients (
  id, slug, name, timezone,
  brand_primary, brand_secondary, phone_display, website,
  brand_voice, seo_keywords, base_hashtags,
  services, cities
) values (
  'a7e0c11e-0000-4000-8000-000000000001',
  'atp',
  'Anytime Plumbing 365',
  'America/Chicago',
  '#0B4F9C',
  '#F2A900',
  '(555) 010-0365',
  'example.com',
  'Friendly, local and straightforward. Proud of tidy, reliable work. No hype.',
  array['plumber', 'emergency plumber', 'water heater repair', 'drain cleaning'],
  array['#plumbing', '#plumber', '#anytimeplumbing365'],
  '[
    {"label": "Water Heater Installation", "short": "Water Heater"},
    {"label": "Water Heater Repair", "short": "Water Heater"},
    {"label": "Drain Cleaning", "short": "Drain Cleaning"},
    {"label": "Leak Repair", "short": "Leak Repair"},
    {"label": "Sewer Line Repair", "short": "Sewer Line"},
    {"label": "Repiping", "short": "Repiping"},
    {"label": "Toilet Repair & Installation", "short": "Toilet Repair"},
    {"label": "Faucet & Fixture Installation", "short": "Fixtures"},
    {"label": "Garbage Disposal", "short": "Disposal"},
    {"label": "Emergency Plumbing", "short": "Emergency"}
  ]'::jsonb,
  array['Dallas', 'Fort Worth', 'Arlington', 'Irving', 'Grand Prairie', 'Hurst', 'Euless', 'Bedford', 'North Richland Hills', 'Haltom City', 'Richland Hills', 'Grapevine', 'Farmers Branch', 'Carrollton', 'Garland', 'Richardson', 'Plano', 'Mesquite', 'Cedar Hill', 'DeSoto', 'Glenn Heights', 'Lancaster', 'Duncanville', 'Red Oak', 'Ovilla', 'Seagoville', 'Balch Springs', 'Sunnyvale', 'Wilmer', 'Addison', 'Coppell', 'Rowlett', 'Sachse', 'Wylie', 'Murphy', 'Allen', 'Frisco', 'McKinney', 'The Colony', 'Little Elm', 'Prosper', 'Celina', 'Denton', 'Lewisville', 'Flower Mound', 'Highland Village', 'Corinth', 'Mansfield', 'Keller', 'Southlake', 'Colleyville', 'Benbrook', 'Burleson', 'Crowley', 'Watauga', 'Saginaw', 'White Settlement', 'Azle', 'Rockwall', 'Heath', 'Royse City', 'Fate', 'Waxahachie', 'Midlothian', 'Ennis', 'Forney', 'Terrell', 'Cleburne']
)
on conflict (slug) do nothing;

insert into public.client_secrets (client_id)
select id from public.clients where slug = 'atp'
on conflict (client_id) do nothing;

insert into public.platform_status (client_id, platform)
select c.id, p.platform
  from public.clients c
 cross join (values ('facebook'::public.platform), ('instagram'::public.platform), ('gbp'::public.platform)) as p(platform)
 where c.slug = 'atp'
on conflict (client_id, platform) do nothing;

insert into public.techs (client_id, name)
select c.id, t.name
  from public.clients c
 cross join (values ('Test Tech')) as t(name)
 where c.slug = 'atp'
on conflict do nothing;
