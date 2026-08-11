-- RelationshipOS — Pune date spots seeding batch 1783712275
-- Run this script in your Supabase SQL Editor.
-- Note: Replace [SUPABASE_PROJECT_URL] with your actual Supabase project URL.

-- Clean up only the specific places inserted by this script to ensure re-runnability
delete from places where name in ('Sorriso', 'Baan Tao', 'Paasha', 'Prem''s', 'Elephant & Co.', 'Tales & Spirits', 'Trikaya', 'Shisha Jazz Cafe', 'Evviva Sky Lounge', 'High Spirits Cafe') and city = 'Pune';

insert into places (name, category, description, city, area, price_level, avg_cost_inr, rating, moods, tags, cover_url) values
  ('Sorriso', 'restaurant',
   'Elegant Italian restaurant at Marriott Suites with pool-side view and candle-lit romantic dinners.',
   'Pune', 'Mundhwa', 3, 2500, 4.5,
   '{romantic,outdoor,foodie}', '{"italian","poolside","romantic"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/sorriso/cover.jpg'),

  ('Baan Tao', 'restaurant',
   'Award-winning pan-Asian restaurant at Hyatt Pune, featuring a beautiful outdoor water-body seating.',
   'Pune', 'Viman Nagar', 3, 3000, 4.6,
   '{romantic,outdoor,indoor}', '{"asian","water-features","fine-dining"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/baan_tao/cover.jpg'),

  ('Paasha', 'restaurant',
   'Sprawling rooftop lounge at JW Marriott with panoramic views of Pune''s skyline, cozy seating.',
   'Pune', 'Senapati Bapat Road', 3, 3500, 4.7,
   '{romantic,outdoor,nightlife}', '{"rooftop","skyline","lounge"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/paasha/cover.jpg'),

  ('Prem''s', 'restaurant',
   'Iconic open-air garden courtyard restaurant, relaxed and classic dining venue in Koregaon Park.',
   'Pune', 'Koregaon Park', 2, 1200, 4.4,
   '{chill,romantic,outdoor}', '{"garden","outdoor","classic"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/prems/cover.jpg'),

  ('Elephant & Co.', 'restaurant',
   'Leafy, pet-friendly gastropub with a chill vibe, excellent craft cocktails and local microbrews.',
   'Pune', 'Kalyani Nagar', 2, 1600, 4.5,
   '{chill,nightlife,outdoor}', '{"gastropub","cocktails","pet-friendly"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/elephant_co/cover.jpg'),

  ('Tales & Spirits', 'restaurant',
   'Fun, vibrant bistro with a green outdoor seating area and creative cocktails.',
   'Pune', 'Senapati Bapat Road', 2, 1400, 4.4,
   '{chill,nightlife,indoor}', '{"cocktails","bistro","chill"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/tales_spirits/cover.jpg'),

  ('Trikaya', 'restaurant',
   'High-end rooftop pan-Asian dining with private cabanas and forest hills views.',
   'Pune', 'Bavdhan', 3, 2000, 4.3,
   '{romantic,outdoor,foodie}', '{"rooftop","cabanas","asian"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/trikaya/cover.jpg'),

  ('Shisha Jazz Cafe', 'live_music',
   'Leafy courtyard with live acoustic sets most evenings — mellow, candle-lit, made for two.',
   'Pune', 'Koregaon Park', 3, 1500, 4.3,
   '{romantic,nightlife,chill}', '{"live-music","evening","courtyard"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/shisha_jazz/cover.jpg'),

  ('Evviva Sky Lounge', 'live_music',
   'Romantic rooftop lounge at Crowne Plaza, beautiful city views and great DJ music.',
   'Pune', 'Bund Garden Road', 3, 2200, 4.3,
   '{romantic,nightlife,outdoor}', '{"rooftop","lounge","cocktails"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/evviva_sky/cover.jpg'),

  ('High Spirits Cafe', 'live_music',
   'Pune''s iconic backyard-style gig venue, great music, live bands, and community vibe.',
   'Pune', 'Koregaon Park', 2, 1500, 4.4,
   '{chill,nightlife,outdoor}', '{"gigs","backyard","drinks"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/high_spirits/cover.jpg');


-- Gallery images mapping for the place_images table
INSERT INTO place_images (place_id, url, position) VALUES
  ((SELECT id FROM places WHERE name = 'Sorriso' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/sorriso/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Sorriso' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/sorriso/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Baan Tao' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/baan_tao/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Baan Tao' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/baan_tao/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Paasha' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/paasha/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Paasha' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/paasha/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Prem''s' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/prems/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Prem''s' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/prems/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Elephant & Co.' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/elephant_co/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Elephant & Co.' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/elephant_co/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Tales & Spirits' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/tales_spirits/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Tales & Spirits' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/tales_spirits/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Trikaya' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/trikaya/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Trikaya' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/trikaya/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Shisha Jazz Cafe' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/shisha_jazz/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Shisha Jazz Cafe' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/shisha_jazz/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Evviva Sky Lounge' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/evviva_sky/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Evviva Sky Lounge' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/evviva_sky/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'High Spirits Cafe' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/high_spirits/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'High Spirits Cafe' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/high_spirits/gallery_2.jpg', 2);
