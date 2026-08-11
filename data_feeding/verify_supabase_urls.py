import urllib.request
import re
import os

def check_urls_in_sql(filepath):
    if not os.path.exists(filepath):
        print(f"Error: File {filepath} not found.")
        return
        
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()
        
    # Extract all Supabase URLs
    urls = re.findall(r"(https://akryxh[^\'\"]+)", content)
    unique_urls = sorted(list(set(urls)))
    
    print(f"\nChecking {len(unique_urls)} unique URLs in {os.path.basename(filepath)}...")
    print("=" * 80)
    
    live_count = 0
    missing_count = 0
    
    for url in unique_urls:
        short_name = url.split("RelationOS_places/")[-1]
        try:
            # We perform a HEAD request or a quick request to check status
            req = urllib.request.Request(url, method='HEAD')
            with urllib.request.urlopen(req, timeout=5) as response:
                if response.status == 200:
                    print(f"✅ Live: {short_name}")
                    live_count += 1
                else:
                    print(f"❌ Missing (Status {response.status}): {short_name}")
                    missing_count += 1
        except Exception as e:
            print(f"❌ Missing/Error: {short_name}")
            missing_count += 1
            
    print("=" * 80)
    print(f"Scan complete: {live_count} live, {missing_count} missing.")

def main():
    # Find all SQL seed files in the current folder
    sql_files = [f for f in os.listdir('.') if f.endswith('.sql') and 'seed_places_' in f]
    if not sql_files:
        # Check seed_10_places.sql too
        if os.path.exists('seed_10_places.sql'):
            sql_files = ['seed_10_places.sql']
        else:
            print("No SQL seed files found in the current directory.")
            return
            
    # Check the most recent files
    for sql_file in sorted(sql_files):
        check_urls_in_sql(sql_file)

if __name__ == '__main__':
    main()
