import os
import json
import urllib.request
import urllib.parse
import re
import ssl
import time
import shutil

# Disable SSL verification for image downloads
ssl._create_default_https_context = ssl._create_unverified_context

# Comprehensive dataset of 40 real, top-rated date spots in Pune
PUNE_PLACES_DATABASE = [
    # Cafes
    {
        "name": "Vohuman Cafe", "category": "cafe",
        "description": "Iconic Irani cafe famous for cheese omelettes and bun maska — cosy, nostalgic, unpretentious.",
        "city": "Pune", "area": "Camp", "price_level": 1, "avg_cost_inr": 300, "rating": 4.5,
        "moods": ["chill", "budget", "foodie"], "tags": ["breakfast", "irani", "classic"], "slug": "vohuman_cafe"
    },
    {
        "name": "The Flour Works", "category": "cafe",
        "description": "Airy all-day European cafe with great coffee and a slow, sunlit weekend-brunch vibe.",
        "city": "Pune", "area": "Kalyani Nagar", "price_level": 2, "avg_cost_inr": 900, "rating": 4.4,
        "moods": ["chill", "romantic", "indoor"], "tags": ["brunch", "coffee", "european"], "slug": "flour_works"
    },
    {
        "name": "The French Window Patisserie", "category": "cafe",
        "description": "Charming European-style patisserie with a cozy, pet-friendly garden courtyard.",
        "city": "Pune", "area": "Koregaon Park", "price_level": 2, "avg_cost_inr": 600, "rating": 4.4,
        "moods": ["chill", "romantic", "outdoor"], "tags": ["bakery", "breakfast", "european"], "slug": "french_window"
    },
    {
        "name": "Pimlico", "category": "cafe",
        "description": "Extremely Instagrammable cafe featuring stunning floral decor and international comfort food.",
        "city": "Pune", "area": "Kothrud", "price_level": 2, "avg_cost_inr": 1200, "rating": 4.2,
        "moods": ["romantic", "chill", "indoor"], "tags": ["floral", "instagrammable", "continental"], "slug": "pimlico"
    },
    {
        "name": "11 East Street Cafe", "category": "cafe",
        "description": "Lively London-themed cafe complete with a iconic red double-decker bus and classic British street vibes.",
        "city": "Pune", "area": "Camp", "price_level": 2, "avg_cost_inr": 1200, "rating": 4.3,
        "moods": ["chill", "foodie", "indoor"], "tags": ["london-theme", "classic", "breakfast"], "slug": "east_street"
    },
    {
        "name": "Cafe Goodluck", "category": "cafe",
        "description": "Famous historic eatery, legendary for bun maska, double omelette, and classic tea.",
        "city": "Pune", "area": "Deccan Gymkhana", "price_level": 1, "avg_cost_inr": 400, "rating": 4.4,
        "moods": ["classic", "irani", "breakfast"], "tags": ["vintage", "classic", "budget"], "slug": "cafe_goodluck"
    },
    {
        "name": "Le Plaisir", "category": "cafe",
        "description": "Incredibly popular European cafe, famous for artisanal macaroons, blueberry cheesecake, and pastas.",
        "city": "Pune", "area": "Deccan Gymkhana", "price_level": 2, "avg_cost_inr": 1200, "rating": 4.7,
        "moods": ["foodie", "romantic", "indoor"], "tags": ["european", "desserts", "popular"], "slug": "le_plaisir"
    },
    {
        "name": "Daily All Day", "category": "cafe",
        "description": "Beautiful, bright white aesthetic cafe with a gorgeous outdoor area and global bistro food.",
        "city": "Pune", "area": "Koregaon Park", "price_level": 2, "avg_cost_inr": 1500, "rating": 4.5,
        "moods": ["aesthetic", "brunch", "outdoor"], "tags": ["bistro", "drinks", "chic"], "slug": "daily_all_day"
    },
    {
        "name": "Marz-O-Rin", "category": "cafe",
        "description": "Historic multi-story building, famous for sandwiches, rolls, and cold coffee.",
        "city": "Pune", "area": "Camp", "price_level": 1, "avg_cost_inr": 400, "rating": 4.4,
        "moods": ["heritage", "budget", "classic"], "tags": ["sandwiches", "nostalgic", "quick-bite"], "slug": "marzorin"
    },
    {
        "name": "Kala Kollective", "category": "cafe",
        "description": "Art-themed cafe where couples can paint, craft, or attend pottery workshops together.",
        "city": "Pune", "area": "Swargate", "price_level": 2, "avg_cost_inr": 800, "rating": 4.5,
        "moods": ["chill", "creative", "indoor"], "tags": ["art-cafe", "pottery", "workshop"], "slug": "kala_kollective"
    },

    # Restaurants
    {
        "name": "Malaka Spice", "category": "restaurant",
        "description": "Lush garden seating and pan-Asian plates — a long-standing romantic dinner favourite.",
        "city": "Pune", "area": "Koregaon Park", "price_level": 3, "avg_cost_inr": 1800, "rating": 4.6,
        "moods": ["romantic", "foodie", "outdoor"], "tags": ["asian", "dinner", "garden"], "slug": "malaka_spice"
    },
    {
        "name": "The Secret Garden", "category": "restaurant",
        "description": "Lush, cottagecore-themed garden restaurant with craft beers and a magical, fairy-lit dinner vibe.",
        "city": "Pune", "area": "Mundhwa", "price_level": 3, "avg_cost_inr": 1400, "rating": 4.0,
        "moods": ["romantic", "outdoor", "nightlife"], "tags": ["garden", "beer", "dinner"], "slug": "secret_garden"
    },
    {
        "name": "Sante Spa Cuisine", "category": "restaurant",
        "description": "Peaceful, green restaurant specializing in healthy, organic, and vegan-friendly dining.",
        "city": "Pune", "area": "Koregaon Park", "price_level": 3, "avg_cost_inr": 1600, "rating": 4.5,
        "moods": ["chill", "foodie", "outdoor"], "tags": ["organic", "vegan", "healthy"], "slug": "sante_spa"
    },
    {
        "name": "L'Apicio", "category": "restaurant",
        "description": "Elegant, modern European restaurant offering refined tasting menus and candle-lit romantic dining.",
        "city": "Pune", "area": "Aundh", "price_level": 3, "avg_cost_inr": 2000, "rating": 4.6,
        "moods": ["romantic", "foodie", "indoor"], "tags": ["european", "dinner", "fine-dining"], "slug": "apicio"
    },
    {
        "name": "Alto Vino", "category": "restaurant",
        "description": "High-end Italian fine dining inside JW Marriott, offering a cozy and luxurious experience.",
        "city": "Pune", "area": "Senapati Bapat Road", "price_level": 3, "avg_cost_inr": 3000, "rating": 4.6,
        "moods": ["romantic", "foodie", "indoor"], "tags": ["fine-dining", "italian", "wine"], "slug": "alto_vino"
    },
    {
        "name": "Boteco", "category": "restaurant",
        "description": "Pune's premier Brazilian restaurant, cozy wood-themed indoor seating and great grilled meats.",
        "city": "Pune", "area": "Koregaon Park", "price_level": 3, "avg_cost_inr": 2500, "rating": 4.5,
        "moods": ["foodie", "romantic", "indoor"], "tags": ["brazilian", "dinner", "steaks"], "slug": "boteco"
    },
    {
        "name": "Sorriso", "category": "restaurant",
        "description": "Elegant Italian restaurant at Marriott Suites with pool-side view and candle-lit romantic dinners.",
        "city": "Pune", "area": "Mundhwa", "price_level": 3, "avg_cost_inr": 2500, "rating": 4.5,
        "moods": ["romantic", "outdoor", "foodie"], "tags": ["italian", "poolside", "romantic"], "slug": "sorriso"
    },
    {
        "name": "Baan Tao", "category": "restaurant",
        "description": "Award-winning pan-Asian restaurant at Hyatt Pune, featuring a beautiful outdoor water-body seating.",
        "city": "Pune", "area": "Viman Nagar", "price_level": 3, "avg_cost_inr": 3000, "rating": 4.6,
        "moods": ["romantic", "outdoor", "indoor"], "tags": ["asian", "water-features", "fine-dining"], "slug": "baan_tao"
    },
    {
        "name": "Paasha", "category": "restaurant",
        "description": "Sprawling rooftop lounge at JW Marriott with panoramic views of Pune's skyline, cozy seating.",
        "city": "Pune", "area": "Senapati Bapat Road", "price_level": 3, "avg_cost_inr": 3500, "rating": 4.7,
        "moods": ["romantic", "outdoor", "nightlife"], "tags": ["rooftop", "skyline", "lounge"], "slug": "paasha"
    },
    {
        "name": "Prem's", "category": "restaurant",
        "description": "Iconic open-air garden courtyard restaurant, relaxed and classic dining venue in Koregaon Park.",
        "city": "Pune", "area": "Koregaon Park", "price_level": 2, "avg_cost_inr": 1200, "rating": 4.4,
        "moods": ["chill", "romantic", "outdoor"], "tags": ["garden", "outdoor", "classic"], "slug": "prems"
    },
    {
        "name": "Elephant & Co.", "category": "restaurant",
        "description": "Leafy, pet-friendly gastropub with a chill vibe, excellent craft cocktails and local microbrews.",
        "city": "Pune", "area": "Kalyani Nagar", "price_level": 2, "avg_cost_inr": 1600, "rating": 4.5,
        "moods": ["chill", "nightlife", "outdoor"], "tags": ["gastropub", "cocktails", "pet-friendly"], "slug": "elephant_co"
    },
    {
        "name": "Tales & Spirits", "category": "restaurant",
        "description": "Fun, vibrant bistro with a green outdoor seating area and creative cocktails.",
        "city": "Pune", "area": "Senapati Bapat Road", "price_level": 2, "avg_cost_inr": 1400, "rating": 4.4,
        "moods": ["chill", "nightlife", "indoor"], "tags": ["cocktails", "bistro", "chill"], "slug": "tales_spirits"
    },
    {
        "name": "Trikaya", "category": "restaurant",
        "description": "High-end rooftop pan-Asian dining with private cabanas and forest hills views.",
        "city": "Pune", "area": "Bavdhan", "price_level": 3, "avg_cost_inr": 2000, "rating": 4.3,
        "moods": ["romantic", "outdoor", "foodie"], "tags": ["rooftop", "cabanas", "asian"], "slug": "trikaya"
    },

    # Live Music / Nightlife
    {
        "name": "Shisha Jazz Cafe", "category": "live_music",
        "description": "Leafy courtyard with live acoustic sets most evenings — mellow, candle-lit, made for two.",
        "city": "Pune", "area": "Koregaon Park", "price_level": 3, "avg_cost_inr": 1500, "rating": 4.3,
        "moods": ["romantic", "nightlife", "chill"], "tags": ["live-music", "evening", "courtyard"], "slug": "shisha_jazz"
    },
    {
        "name": "Evviva Sky Lounge", "category": "live_music",
        "description": "Romantic rooftop lounge at Crowne Plaza, beautiful city views and great DJ music.",
        "city": "Pune", "area": "Bund Garden Road", "price_level": 3, "avg_cost_inr": 2200, "rating": 4.3,
        "moods": ["romantic", "nightlife", "outdoor"], "tags": ["rooftop", "lounge", "cocktails"], "slug": "evviva_sky"
    },
    {
        "name": "High Spirits Cafe", "category": "live_music",
        "description": "Pune's iconic backyard-style gig venue, great music, live bands, and community vibe.",
        "city": "Pune", "area": "Koregaon Park", "price_level": 2, "avg_cost_inr": 1500, "rating": 4.4,
        "moods": ["chill", "nightlife", "outdoor"], "tags": ["gigs", "backyard", "drinks"], "slug": "high_spirits"
    },

    # Attractions / Parks / Nature
    {
        "name": "Sinhagad Fort", "category": "attraction",
        "description": "Sunrise trek and misty ramparts with valley views — pithla-bhakri and hot chai at the top.",
        "city": "Pune", "area": "Sinhagad", "price_level": 1, "avg_cost_inr": 200, "rating": 4.7,
        "moods": ["adventure", "nature", "outdoor"], "tags": ["trek", "fort", "sunrise"], "slug": "sinhagad_fort"
    },
    {
        "name": "Okayama Friendship Garden", "category": "attraction",
        "description": "Serene 10-acre Japanese garden with tranquil ponds, wooden bridges, waterfalls, and scenic walks.",
        "city": "Pune", "area": "Sinhagad Road", "price_level": 1, "avg_cost_inr": 50, "rating": 4.5,
        "moods": ["nature", "chill", "outdoor"], "tags": ["japanese-garden", "walks", "peaceful"], "slug": "okayama_garden"
    },
    {
        "name": "Empress Botanical Garden", "category": "attraction",
        "description": "Massive, tranquil bio-diverse botanical garden ideal for long, peaceful walks amidst heritage trees.",
        "city": "Pune", "area": "Camp", "price_level": 1, "avg_cost_inr": 50, "rating": 4.4,
        "moods": ["nature", "chill", "outdoor"], "tags": ["botanical", "park", "walks"], "slug": "empress_garden"
    },
    {
        "name": "Parvati Hill", "category": "attraction",
        "description": "Historical hilltop temple complex offering rewarding panoramic views of the city skyline during sunset.",
        "city": "Pune", "area": "Parvati", "price_level": 1, "avg_cost_inr": 50, "rating": 4.6,
        "moods": ["adventure", "nature", "outdoor"], "tags": ["sunset", "hill", "heritage"], "slug": "parvati_hill"
    },
    {
        "name": "Pawna Lake", "category": "attraction",
        "description": "Stunning lakeside camping getaway perfect for stargazing, bonfire nights, and romantic sunset views.",
        "city": "Pune", "area": "Maval", "price_level": 3, "avg_cost_inr": 2500, "rating": 4.7,
        "moods": ["adventure", "nature", "romantic"], "tags": ["camping", "lake", "stargazing"], "slug": "pawna_lake"
    },
    {
        "name": "Osho Garden", "category": "attraction",
        "description": "Serene, lush green escape perfect for quiet walks, meditative vibes, and escaping city noise.",
        "city": "Pune", "area": "Koregaon Park", "price_level": 1, "avg_cost_inr": 0, "rating": 4.4,
        "moods": ["nature", "chill", "outdoor"], "tags": ["meditation", "park", "walks"], "slug": "osho_garden"
    },
    {
        "name": "Aga Khan Palace", "category": "attraction",
        "description": "Historic palace with majestic Italian arches and sprawling green lawns, perfect for walks.",
        "city": "Pune", "area": "Kalyani Nagar", "price_level": 1, "avg_cost_inr": 100, "rating": 4.5,
        "moods": ["nature", "chill", "outdoor"], "tags": ["palace", "history", "gardens"], "slug": "aga_khan"
    },
    {
        "name": "Khadakwasla Dam", "category": "attraction",
        "description": "Scenic lake/dam view, perfect for evening walks, enjoying the breeze, and local street snacks.",
        "city": "Pune", "area": "Sinhagad Road", "price_level": 1, "avg_cost_inr": 150, "rating": 4.3,
        "moods": ["nature", "chill", "outdoor"], "tags": ["lake", "sunset", "scenic"], "slug": "khadakwasla"
    },
    {
        "name": "Mulshi Dam", "category": "attraction",
        "description": "Sprawling lake backwaters surrounded by green hills, ideal for a long drive and quiet picnic.",
        "city": "Pune", "area": "Mulshi", "price_level": 2, "avg_cost_inr": 50, "rating": 4.6,
        "moods": ["nature", "adventure", "outdoor"], "tags": ["picnic", "lake", "nature"], "slug": "mulshi_dam"
    },
    {
        "name": "Lavasa Promenade", "category": "attraction",
        "description": "Waterfront promenade with Italian-style colorful buildings, great for strolls and long drives.",
        "city": "Pune", "area": "Lavasa", "price_level": 2, "avg_cost_inr": 1000, "rating": 4.2,
        "moods": ["outdoor", "chill", "romantic"], "tags": ["lakefront", "walks", "long-drive"], "slug": "lavasa"
    },
    {
        "name": "Vetal Tekdi", "category": "attraction",
        "description": "Highest point in Pune city, scenic sunrise/sunset hikes and peaceful forest trails.",
        "city": "Pune", "area": "Kothrud", "price_level": 1, "avg_cost_inr": 0, "rating": 4.6,
        "moods": ["nature", "adventure", "outdoor"], "tags": ["hill", "trek", "sunrise"], "slug": "vetal_tekdi"
    },
    {
        "name": "Gram Sanskruti Udyan", "category": "attraction",
        "description": "Unique cultural garden showcasing rural Maharashtra heritage, quiet walkways and exhibits.",
        "city": "Pune", "area": "Pashan", "price_level": 1, "avg_cost_inr": 100, "rating": 4.3,
        "moods": ["nature", "chill", "outdoor"], "tags": ["heritage", "park", "walks"], "slug": "gram_sanskruti"
    },
    {
        "name": "Pashan Lake", "category": "attraction",
        "description": "Quiet lake area popular for birdwatching and tranquil nature walks during sunrise.",
        "city": "Pune", "area": "Pashan", "price_level": 1, "avg_cost_inr": 0, "rating": 4.1,
        "moods": ["nature", "chill", "outdoor"], "tags": ["lake", "birds", "nature"], "slug": "pashan_lake"
    },
    {
        "name": "Chokhi Dhani", "category": "attraction",
        "description": "Rajasthani heritage village themed resort with puppet shows, cultural dances, and traditional buffet.",
        "city": "Pune", "area": "Wagholi", "price_level": 2, "avg_cost_inr": 1800, "rating": 4.2,
        "moods": ["foodie", "outdoor", "chill"], "tags": ["theme-village", "dinner", "culture"], "slug": "chokhi_dhani"
    },
    {
        "name": "Fort JadhavGADH", "category": "attraction",
        "description": "300-year-old Maratha fort converted into a heritage hotel; great for a luxury lunch or walk.",
        "city": "Pune", "area": "Hadapsar", "price_level": 3, "avg_cost_inr": 3000, "rating": 4.6,
        "moods": ["romantic", "heritage", "outdoor"], "tags": ["heritage", "fort", "luxury"], "slug": "fort_jadhavgadh"
    }
]

# High-quality stable Unsplash image fallbacks by category
CATEGORY_FALLBACK_IMAGES = {
    "cafe": [
        "https://images.unsplash.com/photo-1554118811-1e0d58224f24?w=800&q=80",
        "https://images.unsplash.com/photo-1445116572660-236099ec97a0?w=800&q=80",
        "https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?w=800&q=80"
    ],
    "restaurant": [
        "https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=800&q=80",
        "https://images.unsplash.com/photo-1414235077428-338989a2e8c0?w=800&q=80",
        "https://images.unsplash.com/photo-1550966871-3ed3cdb5ed0c?w=800&q=80"
    ],
    "attraction": [
        "https://images.unsplash.com/photo-1533105079780-92b9be482077?w=800&q=80",
        "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=800&q=80",
        "https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?w=800&q=80"
    ],
    "live_music": [
        "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=800&q=80",
        "https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=800&q=80",
        "https://images.unsplash.com/photo-1486591978090-58e619d37fe7?w=800&q=80"
    ]
}

REGISTRY_FILE = "scraped_places_registry.json"

def get_image_urls(query, count=10):
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    }
    url = f"https://images.search.yahoo.com/search/images?p={urllib.parse.quote(query)}"
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req) as response:
            html = response.read().decode('utf-8', errors='ignore')
            urls = re.findall(r'data-origurl="([^"]+)"', html)
            if not urls:
                urls = re.findall(r'"ou":"(https?://[^"]+)"', html)
            if not urls:
                urls = re.findall(r'img src="([^"]+)"', html)
            
            cleaned = []
            for u in urls:
                u_clean = urllib.parse.unquote(u.replace('\\/', '/').replace('\\u002f', '/'))
                if u_clean.startswith('http') and 'yimg.com' not in u_clean:
                    cleaned.append(u_clean)
            return cleaned[:count]
    except Exception as e:
        print(f"Error fetching image URLs for {query}: {e}")
        return []

def download_image(url, filepath):
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    }
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=10) as response:
            content = response.read()
            if len(content) > 1000:
                with open(filepath, 'wb') as out_file:
                    out_file.write(content)
                return True
    except Exception as e:
        pass
    return False

def format_pg_array(arr):
    items = [f'"{x}"' for x in arr]
    return f"'{{{','.join(items)}}}'"

def format_pg_text_array(arr):
    return f"'{{{','.join(arr)}}}'"

def reorganize_existing_images(dest_dir):
    if not os.path.exists(dest_dir):
        return
        
    flat_files = [f for f in os.listdir(dest_dir) if os.path.isfile(os.path.join(dest_dir, f))]
    all_slugs = [p['slug'] for p in PUNE_PLACES_DATABASE]
    
    for f in flat_files:
        matched_slug = None
        for slug in all_slugs:
            if f.startswith(f"{slug}_"):
                matched_slug = slug
                break
        
        if matched_slug:
            suffix = f[len(matched_slug) + 1:] 
            slug_dir = os.path.join(dest_dir, matched_slug)
            os.makedirs(slug_dir, exist_ok=True)
            
            old_path = os.path.join(dest_dir, f)
            new_path = os.path.join(slug_dir, suffix)
            
            try:
                shutil.move(old_path, new_path)
                print(f"Reorganized: {f} -> {matched_slug}/{suffix}")
            except Exception as e:
                print(f"Error moving {f}: {e}")

def main():
    dest_dir = "assests"
    
    # 1. Reorganize flat folders if any
    print("Checking and organizing existing images into subfolders...")
    reorganize_existing_images(dest_dir)
    
    # 2. Load registry of already scraped places
    if os.path.exists(REGISTRY_FILE):
        with open(REGISTRY_FILE, 'r') as f:
            registry = json.load(f)
    else:
        registry = []
        
    print(f"Loaded registry: {len(registry)} places already generated.")
    
    # 3. Filter database for unused places
    unused_places = [p for p in PUNE_PLACES_DATABASE if p['name'] not in registry]
    
    if not unused_places:
        print("All 40 places in the database have been generated! Resetting registry to start fresh.")
        registry = []
        unused_places = PUNE_PLACES_DATABASE
        
    print(f"Unused places remaining: {len(unused_places)}")
    
    # 4. Select the next 10 places
    selected_places = unused_places[:10]
    print(f"Selected {len(selected_places)} places for this batch:")
    for p in selected_places:
        print(f" - {p['name']} ({p['area']})")
        
    # Track which images are downloaded successfully
    download_results = {}
    
    # 5. Download images for selected places into their own subfolder
    for place in selected_places:
        place_folder = os.path.join(dest_dir, place['slug'])
        os.makedirs(place_folder, exist_ok=True)
        
        print(f"\nScraping real images for: {place['name']}...")
        urls = get_image_urls(f"{place['name']} Pune", 15)
        
        download_status = [False, False, False]
        targets = [
            os.path.join(place_folder, "cover.jpg"),
            os.path.join(place_folder, "gallery_1.jpg"),
            os.path.join(place_folder, "gallery_2.jpg")
        ]
        
        idx = 0
        for url in urls:
            if idx >= len(targets):
                break
            target_path = targets[idx]
            print(f"  Attempting target {idx+1}/3: {url[:60]}...")
            if download_image(url, target_path):
                print(f"  Success saved: {place['slug']}/{os.path.basename(target_path)}")
                download_status[idx] = True
                idx += 1
            
        download_results[place['name']] = download_status
        
        # Incremental registry save (checkpointing)
        # Saves state immediately so that if script crashes later, it won't repeat these folders
        registry.append(place['name'])
        with open(REGISTRY_FILE, 'w') as f:
            json.dump(registry, f, indent=2)
            
    # 6. Generate SQL seeding file
    timestamp = int(time.time())
    sql_filename = f"seed_places_{timestamp}.sql"
    
    print(f"\nGenerating SQL script: {sql_filename}...")
    
    sql_content = []
    sql_content.append(f"-- RelationshipOS — Pune date spots seeding batch {timestamp}")
    sql_content.append("-- Run this script in your Supabase SQL Editor.")
    sql_content.append("-- Note: Replace [SUPABASE_PROJECT_URL] with your actual Supabase project URL.")
    sql_content.append("\n-- Clean up only the specific places inserted by this script to ensure re-runnability")
    
    place_names_list = ", ".join([f"'{p['name'].replace("'", "''")}'" for p in selected_places])
    sql_content.append(f"delete from places where name in ({place_names_list}) and city = 'Pune';")
    sql_content.append("\ninsert into places (name, category, description, city, area, price_level, avg_cost_inr, rating, moods, tags, cover_url) values")
    
    # Formulate values block
    value_rows = []
    for p in selected_places:
        moods_str = format_pg_text_array(p['moods'])
        tags_str = format_pg_array(p['tags'])
        
        # Determine cover URL: use local storage path if downloaded, else use category stable fallback url
        status = download_results.get(p['name'], [False, False, False])
        if status[0]:
            cover_url = f"https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/{p['slug']}/cover.jpg"
        else:
            # Fallback
            cat = p['category'] if p['category'] in CATEGORY_FALLBACK_IMAGES else 'restaurant'
            cover_url = CATEGORY_FALLBACK_IMAGES[cat][0]
            print(f"Fallback cover image used for {p['name']}: {cover_url}")
            
        desc_escaped = p['description'].replace("'", "''")
        name_escaped = p['name'].replace("'", "''")
        
        row = f"  ('{name_escaped}', '{p['category']}',\n" \
              f"   '{desc_escaped}',\n" \
              f"   '{p['city']}', '{p['area']}', {p['price_level']}, {p['avg_cost_inr']}, {p['rating']},\n" \
              f"   {moods_str}, {tags_str},\n" \
              f"   '{cover_url}')"
        value_rows.append(row)
        
    sql_content.append(",\n\n".join(value_rows) + ";")
    
    # Formulate place_images block
    sql_content.append("\n\n-- Gallery images mapping for the place_images table")
    sql_content.append("INSERT INTO place_images (place_id, url, position) VALUES")
    
    image_rows = []
    for p in selected_places:
        name_escaped = p['name'].replace("'", "''")
        status = download_results.get(p['name'], [False, False, False])
        cat = p['category'] if p['category'] in CATEGORY_FALLBACK_IMAGES else 'restaurant'
        
        # Gallery 1
        if status[1]:
            g1_url = f"https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/{p['slug']}/gallery_1.jpg"
        else:
            g1_url = CATEGORY_FALLBACK_IMAGES[cat][1]
            print(f"Fallback gallery 1 used for {p['name']}: {g1_url}")
            
        # Gallery 2
        if status[2]:
            g2_url = f"https://akryxhbedgyfvhqtlcgp.supabase.co/storage/v1/object/public/RelationOS_places/{p['slug']}/gallery_2.jpg"
        else:
            g2_url = CATEGORY_FALLBACK_IMAGES[cat][2]
            print(f"Fallback gallery 2 used for {p['name']}: {g2_url}")
            
        r1 = f"  ((SELECT id FROM places WHERE name = '{name_escaped}' AND city = 'Pune' LIMIT 1), '{g1_url}', 1)"
        r2 = f"  ((SELECT id FROM places WHERE name = '{name_escaped}' AND city = 'Pune' LIMIT 1), '{g2_url}', 2)"
        image_rows.extend([r1, r2])
        
    sql_content.append(",\n".join(image_rows) + ";\n")
    
    # Write to file
    with open(sql_filename, 'w', encoding='utf-8') as f:
        f.write("\n".join(sql_content))
        
    print(f"\nSQL file written successfully to: {sql_filename}")
    print(f"Total registry updated: {len(registry)} generated places saved.")
    
    # Instructions printed to user to solve folder repetition in Supabase
    print("\n" + "="*80)
    print("INSTRUCTIONS FOR UPLOADING IMAGES TO SUPABASE TO PREVENT FOLDER REPETITION:")
    print("1. Open the Supabase console, go to Storage, and click on your 'place-images' bucket.")
    print("2. Open your local 'assests' folder on your desktop.")
    print("3. IMPORTANT: Select all the SUBFOLDERS (e.g. 'vohuman_cafe', 'pimlico', etc.) inside 'assests'.")
    print("   Do NOT select the 'assests' folder itself.")
    print("4. Drag and drop those selected subfolders directly into the root of the 'place-images' bucket.")
    print("5. This ensures URLs resolve to 'place-images/vohuman_cafe/cover.jpg' without repeating 'assests/' path.")
    print("="*80 + "\n")

if __name__ == '__main__':
    main()
