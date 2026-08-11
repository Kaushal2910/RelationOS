-- RelationshipOS — Pune date spots seeding batch 1783712071
-- Run this script in your Supabase SQL Editor.
-- Note: Replace [SUPABASE_PROJECT_URL] with your actual Supabase project URL.

-- Clean up only the specific places inserted by this script to ensure re-runnability
delete from places where name in ('Vohuman Cafe', 'The Flour Works', 'Cafe Goodluck', 'Le Plaisir', 'Daily All Day', 'Marz-O-Rin', 'Kala Kollective', 'Malaka Spice', 'Alto Vino', 'Boteco') and city = 'Pune';

insert into places (name, category, description, city, area, price_level, avg_cost_inr, rating, moods, tags, cover_url) values
  ('Vohuman Cafe', 'cafe',
   'Iconic Irani cafe famous for cheese omelettes and bun maska — cosy, nostalgic, unpretentious.',
   'Pune', 'Camp', 1, 300, 4.5,
   '{chill,budget,foodie}', '{"breakfast","irani","classic"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/vohuman_cafe/cover.jpg'),

  ('The Flour Works', 'cafe',
   'Airy all-day European cafe with great coffee and a slow, sunlit weekend-brunch vibe.',
   'Pune', 'Kalyani Nagar', 2, 900, 4.4,
   '{chill,romantic,indoor}', '{"brunch","coffee","european"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/flour_works/cover.jpg'),

  ('Cafe Goodluck', 'cafe',
   'Famous historic eatery, legendary for bun maska, double omelette, and classic tea.',
   'Pune', 'Deccan Gymkhana', 1, 400, 4.4,
   '{classic,irani,breakfast}', '{"vintage","classic","budget"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/cafe_goodluck/cover.jpg'),

  ('Le Plaisir', 'cafe',
   'Incredibly popular European cafe, famous for artisanal macaroons, blueberry cheesecake, and pastas.',
   'Pune', 'Deccan Gymkhana', 2, 1200, 4.7,
   '{foodie,romantic,indoor}', '{"european","desserts","popular"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/le_plaisir/cover.jpg'),

  ('Daily All Day', 'cafe',
   'Beautiful, bright white aesthetic cafe with a gorgeous outdoor area and global bistro food.',
   'Pune', 'Koregaon Park', 2, 1500, 4.5,
   '{aesthetic,brunch,outdoor}', '{"bistro","drinks","chic"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/daily_all_day/cover.jpg'),

  ('Marz-O-Rin', 'cafe',
   'Historic multi-story building, famous for sandwiches, rolls, and cold coffee.',
   'Pune', 'Camp', 1, 400, 4.4,
   '{heritage,budget,classic}', '{"sandwiches","nostalgic","quick-bite"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/marzorin/cover.jpg'),

  ('Kala Kollective', 'cafe',
   'Art-themed cafe where couples can paint, craft, or attend pottery workshops together.',
   'Pune', 'Swargate', 2, 800, 4.5,
   '{chill,creative,indoor}', '{"art-cafe","pottery","workshop"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/kala_kollective/cover.jpg'),

  ('Malaka Spice', 'restaurant',
   'Lush garden seating and pan-Asian plates — a long-standing romantic dinner favourite.',
   'Pune', 'Koregaon Park', 3, 1800, 4.6,
   '{romantic,foodie,outdoor}', '{"asian","dinner","garden"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/malaka_spice/cover.jpg'),

  ('Alto Vino', 'restaurant',
   'High-end Italian fine dining inside JW Marriott, offering a cozy and luxurious experience.',
   'Pune', 'Senapati Bapat Road', 3, 3000, 4.6,
   '{romantic,foodie,indoor}', '{"fine-dining","italian","wine"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/alto_vino/cover.jpg'),

  ('Boteco', 'restaurant',
   'Pune''s premier Brazilian restaurant, cozy wood-themed indoor seating and great grilled meats.',
   'Pune', 'Koregaon Park', 3, 2500, 4.5,
   '{foodie,romantic,indoor}', '{"brazilian","dinner","steaks"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/boteco/cover.jpg');


-- Gallery images mapping for the place_images table
INSERT INTO place_images (place_id, url, position) VALUES
  ((SELECT id FROM places WHERE name = 'Vohuman Cafe' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/vohuman_cafe/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Vohuman Cafe' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/vohuman_cafe/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'The Flour Works' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/flour_works/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'The Flour Works' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/flour_works/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Cafe Goodluck' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/cafe_goodluck/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Cafe Goodluck' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/cafe_goodluck/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Le Plaisir' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/le_plaisir/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Le Plaisir' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/le_plaisir/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Daily All Day' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/daily_all_day/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Daily All Day' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/daily_all_day/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Marz-O-Rin' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/marzorin/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Marz-O-Rin' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/marzorin/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Kala Kollective' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/kala_kollective/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Kala Kollective' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/kala_kollective/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Malaka Spice' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/malaka_spice/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Malaka Spice' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/malaka_spice/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Alto Vino' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/alto_vino/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Alto Vino' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/alto_vino/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Boteco' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/boteco/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Boteco' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/boteco/gallery_2.jpg', 2);
