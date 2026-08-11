-- RelationshipOS — P0 seed: 10 real date spots in Pune.
-- Run AFTER 0001_places.sql, in the Supabase SQL Editor.
-- cover_url uses stable URLs or your Supabase Storage URL.
-- Note: Replace [SUPABASE_PROJECT_URL] with your actual Supabase project URL (e.g., https://xyz.supabase.co).
-- Re-runnable: clears prior manual seed first.

delete from places where source = 'manual' and city = 'Pune';

insert into places (name, category, description, city, area, price_level, avg_cost_inr, rating, moods, tags, cover_url) values
  ('The French Window Patisserie', 'cafe',
   'Charming European-style patisserie with a cozy, pet-friendly garden courtyard.',
   'Pune', 'Koregaon Park', 2, 600, 4.4,
   '{chill,romantic,outdoor}', '{"bakery","breakfast","european"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/french_window/cover.jpg'),

  ('Pimlico', 'cafe',
   'Extremely Instagrammable cafe featuring stunning floral decor and international comfort food.',
   'Pune', 'Kothrud', 2, 1200, 4.2,
   '{romantic,chill,indoor}', '{"floral","instagrammable","continental"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/pimlico/cover.jpg'),

  ('The Secret Garden', 'restaurant',
   'Lush, cottagecore-themed garden restaurant with craft beers and a magical, fairy-lit dinner vibe.',
   'Pune', 'Mundhwa', 3, 1400, 4.0,
   '{romantic,outdoor,nightlife}', '{"garden","beer","dinner"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/secret_garden/cover.jpg'),

  ('Okayama Friendship Garden', 'attraction',
   'Serene 10-acre Japanese garden with tranquil ponds, wooden bridges, waterfalls, and scenic walks.',
   'Pune', 'Sinhagad Road', 1, 50, 4.5,
   '{nature,chill,outdoor}', '{"japanese-garden","walks","peaceful"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/okayama_garden/cover.jpg'),

  ('Sante Spa Cuisine', 'restaurant',
   'Peaceful, green restaurant specializing in healthy, organic, and vegan-friendly dining.',
   'Pune', 'Koregaon Park', 3, 1600, 4.5,
   '{chill,foodie,outdoor}', '{"organic","vegan","healthy"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/sante_spa/cover.jpg'),

  ('Empress Botanical Garden', 'attraction',
   'Massive, tranquil bio-diverse botanical garden ideal for long, peaceful walks amidst heritage trees.',
   'Pune', 'Camp', 1, 50, 4.4,
   '{nature,chill,outdoor}', '{"botanical","park","walks"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/empress_garden/cover.jpg'),

  ('Parvati Hill', 'attraction',
   'Historical hilltop temple complex offering rewarding panoramic views of the city skyline during sunset.',
   'Pune', 'Parvati', 1, 50, 4.6,
   '{adventure,nature,outdoor}', '{"sunset","hill","heritage"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/parvati_hill/cover.jpg'),

  ('Pawna Lake', 'attraction',
   'Stunning lakeside camping getaway perfect for stargazing, bonfire nights, and romantic sunset views.',
   'Pune', 'Maval', 3, 2500, 4.7,
   '{adventure,nature,romantic}', '{"camping","lake","stargazing"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/pawna_lake/cover.jpg'),

  ('11 East Street Cafe', 'cafe',
   'Lively London-themed cafe complete with a iconic red double-decker bus and classic British street vibes.',
   'Pune', 'Camp', 2, 1200, 4.3,
   '{chill,foodie,indoor}', '{"london-theme","classic","breakfast"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/east_street/cover.jpg'),

  ('L''Apicio', 'restaurant',
   'Elegant, modern European restaurant offering refined tasting menus and candle-lit romantic dining.',
   'Pune', 'Aundh', 3, 2000, 4.6,
   '{romantic,foodie,indoor}', '{"european","dinner","fine-dining"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/apicio/cover.jpg');

-- Gallery images seeding into place_images table
-- These will map the downloaded gallery images to the places via a subquery.
INSERT INTO place_images (place_id, url, position) VALUES
  ((SELECT id FROM places WHERE name = 'The French Window Patisserie' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/french_window/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'The French Window Patisserie' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/french_window/gallery_2.jpg', 2),
  
  ((SELECT id FROM places WHERE name = 'Pimlico' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/pimlico/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Pimlico' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/pimlico/gallery_2.jpg', 2),

  ((SELECT id FROM places WHERE name = 'The Secret Garden' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/secret_garden/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'The Secret Garden' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/secret_garden/gallery_2.jpg', 2),

  ((SELECT id FROM places WHERE name = 'Okayama Friendship Garden' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/okayama_garden/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Okayama Friendship Garden' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/okayama_garden/gallery_2.jpg', 2),

  ((SELECT id FROM places WHERE name = 'Sante Spa Cuisine' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/sante_spa/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Sante Spa Cuisine' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/sante_spa/gallery_2.jpg', 2),

  ((SELECT id FROM places WHERE name = 'Empress Botanical Garden' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/empress_garden/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Empress Botanical Garden' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/empress_garden/gallery_2.jpg', 2),

  ((SELECT id FROM places WHERE name = 'Parvati Hill' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/parvati_hill/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Parvati Hill' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/parvati_hill/gallery_2.jpg', 2),

  ((SELECT id FROM places WHERE name = 'Pawna Lake' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/pawna_lake/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Pawna Lake' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/pawna_lake/gallery_2.jpg', 2),

  ((SELECT id FROM places WHERE name = '11 East Street Cafe' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/east_street/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = '11 East Street Cafe' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/east_street/gallery_2.jpg', 2),

  ((SELECT id FROM places WHERE name = 'L''Apicio' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/apicio/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'L''Apicio' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/apicio/gallery_2.jpg', 2);
