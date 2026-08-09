/**
 * Hand-written stub of the Supabase schema (P0 subset: places + place_images).
 * Mirrors Backend_Schema.md §4.4–4.5. Replace later with the generated file:
 *   supabase gen types typescript --project-id <ref> > lib/database.types.ts
 */

export type PlaceCategory =
  | 'restaurant'
  | 'cafe'
  | 'resort'
  | 'art_cafe'
  | 'pottery'
  | 'adventure'
  | 'movie'
  | 'workshop'
  | 'event'
  | 'live_music'
  | 'festival'
  | 'attraction'
  | 'experience'
  | 'other';

export type MoodTag =
  | 'romantic'
  | 'budget'
  | 'luxury'
  | 'adventure'
  | 'nature'
  | 'nightlife'
  | 'indoor'
  | 'outdoor'
  | 'trending'
  | 'chill'
  | 'foodie';

export type PlaceSource = 'manual' | 'google_places' | 'import';

export interface PlaceRow {
  id: string;
  name: string;
  category: PlaceCategory;
  description: string | null;
  city: string;
  area: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  price_level: number | null;
  avg_cost_inr: number | null;
  rating: number | null;
  moods: MoodTag[];
  tags: string[];
  timings: Record<string, unknown> | null;
  booking_url: string | null;
  cover_url: string | null;
  source: PlaceSource;
  external_ref: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PlaceImageRow {
  id: string;
  place_id: string;
  url: string;
  position: number;
  blurhash: string | null;
  created_at: string;
}

export interface ProfileRow {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  city: string | null;
  onboarded_at: string | null;
  couple_id: string | null;
  pairing_skipped_at: string | null;
  created_at: string;
  updated_at: string;
}

export type CoupleStatus = 'pending' | 'active';

export interface CoupleRow {
  id: string;
  user_a_id: string;
  user_b_id: string | null;
  status: CoupleStatus;
  paired_at: string | null;
  created_at: string;
  updated_at: string;
  streak_count: number;
  last_snap_at: string | null;
}

export interface InviteCodeRow {
  code: string;
  couple_id: string;
  created_by: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export type SwipeDecision = 'like' | 'pass' | 'superlike';

export interface SwipeRow {
  id: string;
  user_id: string;
  place_id: string;
  decision: SwipeDecision;
  created_at: string;
}

export type ItemStatus = 'planned' | 'done' | 'cancelled';

export type CalendarType =
  | 'date'
  | 'anniversary'
  | 'birthday'
  | 'trip'
  | 'movie_night'
  | 'reservation'
  | 'event'
  | 'other';

export interface WishlistRow {
  id: string;
  /** Null for personal like rows (solo or per-user); set for couple matches. */
  couple_id: string | null;
  /** The swiper for personal rows; null for legacy couple-match rows. */
  created_by: string | null;
  place_id: string;
  status: ItemStatus;
  both_liked_at: string;
  created_at: string;
}

export interface CalendarItemRow {
  id: string;
  /** Null when created solo (private via created_by); set when shared. */
  couple_id: string | null;
  place_id: string | null;
  created_by: string;
  title: string;
  type: CalendarType;
  starts_at: string;
  ends_at: string | null;
  status: ItemStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface MemoryRow {
  id: string;
  /** Null = private memory (visible to creator only until explicitly shared). */
  couple_id: string | null;
  calendar_item_id: string | null;
  place_id: string | null;
  created_by: string;
  title: string | null;
  note: string | null;
  memory_date: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface MemoryMediaRow {
  id: string;
  memory_id: string;
  url: string;
  type: string;
  blurhash: string | null;
  position: number;
  created_at: string;
}

export interface DailySnapRow {
  id: string;
  couple_id: string;
  sender_id: string;
  media_path: string;
  caption: string | null;
  view_mode: 'once' | 'twice';
  views_count: number;
  created_at: string;
  deleted_at: string | null;
}

export interface Database {
  public: {
    Tables: {
      places: {
        Row: PlaceRow;
        Insert: Partial<PlaceRow> & Pick<PlaceRow, 'name' | 'category' | 'city'>;
        Update: Partial<PlaceRow>;
        Relationships: [];
      };
      place_images: {
        Row: PlaceImageRow;
        Insert: Partial<PlaceImageRow> & Pick<PlaceImageRow, 'place_id' | 'url'>;
        Update: Partial<PlaceImageRow>;
        Relationships: [];
      };
      profiles: {
        Row: ProfileRow;
        Insert: Partial<ProfileRow> & Pick<ProfileRow, 'id'>;
        Update: Partial<ProfileRow>;
        Relationships: [];
      };
      couples: {
        Row: CoupleRow;
        Insert: Partial<CoupleRow> & Pick<CoupleRow, 'user_a_id'>;
        Update: Partial<CoupleRow>;
        Relationships: [];
      };
      invite_codes: {
        Row: InviteCodeRow;
        Insert: Partial<InviteCodeRow> & Pick<InviteCodeRow, 'code' | 'couple_id' | 'created_by'>;
        Update: Partial<InviteCodeRow>;
        Relationships: [];
      };
      swipes: {
        Row: SwipeRow;
        Insert: Partial<SwipeRow> & Pick<SwipeRow, 'user_id' | 'place_id' | 'decision'>;
        Update: Partial<SwipeRow>;
        Relationships: [];
      };
      wishlist: {
        Row: WishlistRow;
        Insert: Partial<WishlistRow> & Pick<WishlistRow, 'couple_id' | 'place_id'>;
        Update: Partial<WishlistRow>;
        Relationships: [];
      };
      calendar_items: {
        Row: CalendarItemRow;
        Insert: Partial<CalendarItemRow> & Pick<CalendarItemRow, 'couple_id' | 'created_by' | 'title' | 'starts_at'>;
        Update: Partial<CalendarItemRow>;
        Relationships: [];
      };
      memories: {
        Row: MemoryRow;
        Insert: Partial<MemoryRow> & Pick<MemoryRow, 'couple_id' | 'created_by' | 'memory_date'>;
        Update: Partial<MemoryRow>;
        Relationships: [];
      };
      memory_media: {
        Row: MemoryMediaRow;
        Insert: Partial<MemoryMediaRow> & Pick<MemoryMediaRow, 'memory_id' | 'url'>;
        Update: Partial<MemoryMediaRow>;
        Relationships: [];
      };
      daily_snaps: {
        Row: DailySnapRow;
        Insert: Partial<DailySnapRow> & Pick<DailySnapRow, 'couple_id' | 'sender_id' | 'media_path'>;
        Update: Partial<DailySnapRow>;
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      redeem_invite_code: {
        Args: { p_code: string };
        Returns: string;
      };
      handle_swipe_match: {
        Args: Record<string, never>;
        Returns: unknown;
      };
      get_deck_for_user: {
        Args: {
          p_user_id: string;
          p_city?: string;
          p_moods?: string[];
          p_price_level?: number;
        };
        Returns: PlaceRow[];
      };
      get_wishlist_for_user: {
        Args: { p_user_id: string };
        Returns: {
          id: string;
          place_id: string;
          both_liked: boolean;
          liked_at: string;
          place: PlaceRow;
        }[];
      };
      expire_old_wishlist: {
        Args: Record<string, never>;
        Returns: number;
      };
      merge_solo_data_on_pair: {
        Args: Record<string, never>;
        Returns: number;
      };
    };
    Enums: {
      place_category: PlaceCategory;
      mood_tag: MoodTag;
      place_source: PlaceSource;
      couple_status: CoupleStatus;
      swipe_decision: SwipeDecision;
      item_status: ItemStatus;
    };
    CompositeTypes: { [_ in never]: never };
  };
}
