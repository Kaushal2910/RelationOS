-- RelationshipOS — Pune date spots seeding batch 1783754222
-- Run this script in your Supabase SQL Editor.
-- Note: Replace [SUPABASE_PROJECT_URL] with your actual Supabase project URL.

-- Clean up only the specific places inserted by this script to ensure re-runnability
delete from places where name in ('Sinhagad Fort', 'Osho Garden', 'Aga Khan Palace', 'Khadakwasla Dam', 'Mulshi Dam', 'Lavasa Promenade', 'Vetal Tekdi', 'Gram Sanskruti Udyan', 'Pashan Lake', 'Chokhi Dhani') and city = 'Pune';

insert into places (name, category, description, city, area, price_level, avg_cost_inr, rating, moods, tags, cover_url) values
  ('Sinhagad Fort', 'attraction',
   'Sunrise trek and misty ramparts with valley views — pithla-bhakri and hot chai at the top.',
   'Pune', 'Sinhagad', 1, 200, 4.7,
   '{adventure,nature,outdoor}', '{"trek","fort","sunrise"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/sinhagad_fort/cover.jpg'),

  ('Osho Garden', 'attraction',
   'Serene, lush green escape perfect for quiet walks, meditative vibes, and escaping city noise.',
   'Pune', 'Koregaon Park', 1, 0, 4.4,
   '{nature,chill,outdoor}', '{"meditation","park","walks"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/osho_garden/cover.jpg'),

  ('Aga Khan Palace', 'attraction',
   'Historic palace with majestic Italian arches and sprawling green lawns, perfect for walks.',
   'Pune', 'Kalyani Nagar', 1, 100, 4.5,
   '{nature,chill,outdoor}', '{"palace","history","gardens"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/aga_khan/cover.jpg'),

  ('Khadakwasla Dam', 'attraction',
   'Scenic lake/dam view, perfect for evening walks, enjoying the breeze, and local street snacks.',
   'Pune', 'Sinhagad Road', 1, 150, 4.3,
   '{nature,chill,outdoor}', '{"lake","sunset","scenic"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/khadakwasla/cover.jpg'),

  ('Mulshi Dam', 'attraction',
   'Sprawling lake backwaters surrounded by green hills, ideal for a long drive and quiet picnic.',
   'Pune', 'Mulshi', 2, 50, 4.6,
   '{nature,adventure,outdoor}', '{"picnic","lake","nature"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/mulshi_dam/cover.jpg'),

  ('Lavasa Promenade', 'attraction',
   'Waterfront promenade with Italian-style colorful buildings, great for strolls and long drives.',
   'Pune', 'Lavasa', 2, 1000, 4.2,
   '{outdoor,chill,romantic}', '{"lakefront","walks","long-drive"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/lavasa/cover.jpg'),

  ('Vetal Tekdi', 'attraction',
   'Highest point in Pune city, scenic sunrise/sunset hikes and peaceful forest trails.',
   'Pune', 'Kothrud', 1, 0, 4.6,
   '{nature,adventure,outdoor}', '{"hill","trek","sunrise"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/vetal_tekdi/cover.jpg'),

  ('Gram Sanskruti Udyan', 'attraction',
   'Unique cultural garden showcasing rural Maharashtra heritage, quiet walkways and exhibits.',
   'Pune', 'Pashan', 1, 100, 4.3,
   '{nature,chill,outdoor}', '{"heritage","park","walks"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/gram_sanskruti/cover.jpg'),

  ('Pashan Lake', 'attraction',
   'Quiet lake area popular for birdwatching and tranquil nature walks during sunrise.',
   'Pune', 'Pashan', 1, 0, 4.1,
   '{nature,chill,outdoor}', '{"lake","birds","nature"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/pashan_lake/cover.jpg'),

  ('Chokhi Dhani', 'attraction',
   'Rajasthani heritage village themed resort with puppet shows, cultural dances, and traditional buffet.',
   'Pune', 'Wagholi', 2, 1800, 4.2,
   '{foodie,outdoor,chill}', '{"theme-village","dinner","culture"}',
   'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/chokhi_dhani/cover.jpg');


-- Gallery images mapping for the place_images table
INSERT INTO place_images (place_id, url, position) VALUES
  ((SELECT id FROM places WHERE name = 'Sinhagad Fort' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/sinhagad_fort/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Sinhagad Fort' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/sinhagad_fort/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Osho Garden' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/osho_garden/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Osho Garden' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/osho_garden/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Aga Khan Palace' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/aga_khan/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Aga Khan Palace' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/aga_khan/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Khadakwasla Dam' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/khadakwasla/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Khadakwasla Dam' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/khadakwasla/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Mulshi Dam' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/mulshi_dam/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Mulshi Dam' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/mulshi_dam/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Lavasa Promenade' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/lavasa/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Lavasa Promenade' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/lavasa/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Vetal Tekdi' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/vetal_tekdi/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Vetal Tekdi' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/vetal_tekdi/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Gram Sanskruti Udyan' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/gram_sanskruti/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Gram Sanskruti Udyan' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/gram_sanskruti/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Pashan Lake' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/pashan_lake/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Pashan Lake' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/pashan_lake/gallery_2.jpg', 2),
  ((SELECT id FROM places WHERE name = 'Chokhi Dhani' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/chokhi_dhani/gallery_1.jpg', 1),
  ((SELECT id FROM places WHERE name = 'Chokhi Dhani' AND city = 'Pune' LIMIT 1), 'https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/chokhi_dhani/gallery_2.jpg', 2);
