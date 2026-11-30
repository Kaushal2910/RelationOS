export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: '14.5';
  };
  public: {
    Tables: {
      calendar_items: {
        Row: {
          couple_id: string | null;
          created_at: string | null;
          created_by: string;
          deleted_at: string | null;
          ends_at: string | null;
          id: string;
          notes: string | null;
          place_id: string | null;
          starts_at: string;
          status: string | null;
          title: string;
          type: string;
          updated_at: string | null;
        };
        Insert: {
          couple_id?: string | null;
          created_at?: string | null;
          created_by: string;
          deleted_at?: string | null;
          ends_at?: string | null;
          id?: string;
          notes?: string | null;
          place_id?: string | null;
          starts_at: string;
          status?: string | null;
          title: string;
          type?: string;
          updated_at?: string | null;
        };
        Update: {
          couple_id?: string | null;
          created_at?: string | null;
          created_by?: string;
          deleted_at?: string | null;
          ends_at?: string | null;
          id?: string;
          notes?: string | null;
          place_id?: string | null;
          starts_at?: string;
          status?: string | null;
          title?: string;
          type?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'calendar_items_couple_id_fkey';
            columns: ['couple_id'];
            isOneToOne: false;
            referencedRelation: 'couples';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'calendar_items_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'calendar_items_place_id_fkey';
            columns: ['place_id'];
            isOneToOne: false;
            referencedRelation: 'places';
            referencedColumns: ['id'];
          },
        ];
      };
      couples: {
        Row: {
          created_at: string | null;
          id: string;
          last_streak_date: string | null;
          paired_at: string | null;
          status: Database['public']['Enums']['couple_status'];
          streak_count: number;
          updated_at: string | null;
          user_a_id: string;
          user_b_id: string | null;
        };
        Insert: {
          created_at?: string | null;
          id?: string;
          last_streak_date?: string | null;
          paired_at?: string | null;
          status?: Database['public']['Enums']['couple_status'];
          streak_count?: number;
          updated_at?: string | null;
          user_a_id: string;
          user_b_id?: string | null;
        };
        Update: {
          created_at?: string | null;
          id?: string;
          last_streak_date?: string | null;
          paired_at?: string | null;
          status?: Database['public']['Enums']['couple_status'];
          streak_count?: number;
          updated_at?: string | null;
          user_a_id?: string;
          user_b_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'couples_user_a_id_fkey';
            columns: ['user_a_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'couples_user_b_id_fkey';
            columns: ['user_b_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      daily_snaps: {
        Row: {
          caption: string | null;
          couple_id: string;
          created_at: string | null;
          deleted_at: string | null;
          id: string;
          media_path: string;
          sender_id: string;
          view_mode: string;
          views_count: number;
        };
        Insert: {
          caption?: string | null;
          couple_id: string;
          created_at?: string | null;
          deleted_at?: string | null;
          id?: string;
          media_path: string;
          sender_id: string;
          view_mode?: string;
          views_count?: number;
        };
        Update: {
          caption?: string | null;
          couple_id?: string;
          created_at?: string | null;
          deleted_at?: string | null;
          id?: string;
          media_path?: string;
          sender_id?: string;
          view_mode?: string;
          views_count?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'daily_snaps_couple_id_fkey';
            columns: ['couple_id'];
            isOneToOne: false;
            referencedRelation: 'couples';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'daily_snaps_sender_id_fkey';
            columns: ['sender_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      error_logs: {
        Row: {
          app_version: string | null;
          created_at: string;
          data: Json | null;
          error: Json | null;
          id: number;
          level: string;
          msg: string;
          platform: string | null;
          stack: string | null;
          user_id: string;
        };
        Insert: {
          app_version?: string | null;
          created_at?: string;
          data?: Json | null;
          error?: Json | null;
          id?: never;
          level?: string;
          msg: string;
          platform?: string | null;
          stack?: string | null;
          user_id: string;
        };
        Update: {
          app_version?: string | null;
          created_at?: string;
          data?: Json | null;
          error?: Json | null;
          id?: never;
          level?: string;
          msg?: string;
          platform?: string | null;
          stack?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      invite_codes: {
        Row: {
          code: string;
          couple_id: string;
          created_at: string | null;
          created_by: string;
          expires_at: string;
          used_at: string | null;
        };
        Insert: {
          code: string;
          couple_id: string;
          created_at?: string | null;
          created_by: string;
          expires_at?: string;
          used_at?: string | null;
        };
        Update: {
          code?: string;
          couple_id?: string;
          created_at?: string | null;
          created_by?: string;
          expires_at?: string;
          used_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'invite_codes_couple_id_fkey';
            columns: ['couple_id'];
            isOneToOne: false;
            referencedRelation: 'couples';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'invite_codes_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      memories: {
        Row: {
          calendar_item_id: string | null;
          couple_id: string | null;
          created_at: string | null;
          created_by: string;
          deleted_at: string | null;
          id: string;
          memory_date: string;
          note: string | null;
          place_id: string | null;
          title: string | null;
          updated_at: string | null;
        };
        Insert: {
          calendar_item_id?: string | null;
          couple_id?: string | null;
          created_at?: string | null;
          created_by: string;
          deleted_at?: string | null;
          id?: string;
          memory_date: string;
          note?: string | null;
          place_id?: string | null;
          title?: string | null;
          updated_at?: string | null;
        };
        Update: {
          calendar_item_id?: string | null;
          couple_id?: string | null;
          created_at?: string | null;
          created_by?: string;
          deleted_at?: string | null;
          id?: string;
          memory_date?: string;
          note?: string | null;
          place_id?: string | null;
          title?: string | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'memories_calendar_item_id_fkey';
            columns: ['calendar_item_id'];
            isOneToOne: false;
            referencedRelation: 'calendar_items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'memories_couple_id_fkey';
            columns: ['couple_id'];
            isOneToOne: false;
            referencedRelation: 'couples';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'memories_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'memories_place_id_fkey';
            columns: ['place_id'];
            isOneToOne: false;
            referencedRelation: 'places';
            referencedColumns: ['id'];
          },
        ];
      };
      memory_media: {
        Row: {
          blurhash: string | null;
          created_at: string | null;
          id: string;
          memory_id: string;
          position: number | null;
          type: string;
          url: string;
        };
        Insert: {
          blurhash?: string | null;
          created_at?: string | null;
          id?: string;
          memory_id: string;
          position?: number | null;
          type?: string;
          url: string;
        };
        Update: {
          blurhash?: string | null;
          created_at?: string | null;
          id?: string;
          memory_id?: string;
          position?: number | null;
          type?: string;
          url?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'memory_media_memory_id_fkey';
            columns: ['memory_id'];
            isOneToOne: false;
            referencedRelation: 'memories';
            referencedColumns: ['id'];
          },
        ];
      };
      place_images: {
        Row: {
          blurhash: string | null;
          created_at: string | null;
          id: string;
          place_id: string;
          position: number | null;
          url: string;
        };
        Insert: {
          blurhash?: string | null;
          created_at?: string | null;
          id?: string;
          place_id: string;
          position?: number | null;
          url: string;
        };
        Update: {
          blurhash?: string | null;
          created_at?: string | null;
          id?: string;
          place_id?: string;
          position?: number | null;
          url?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'place_images_place_id_fkey';
            columns: ['place_id'];
            isOneToOne: false;
            referencedRelation: 'places';
            referencedColumns: ['id'];
          },
        ];
      };
      places: {
        Row: {
          address: string | null;
          area: string | null;
          avg_cost_inr: number | null;
          booking_url: string | null;
          category: Database['public']['Enums']['place_category'];
          city: string;
          cover_url: string | null;
          created_at: string | null;
          description: string | null;
          external_ref: string | null;
          id: string;
          is_active: boolean | null;
          lat: number | null;
          lng: number | null;
          moods: Database['public']['Enums']['mood_tag'][] | null;
          name: string;
          price_level: number | null;
          rating: number | null;
          source: Database['public']['Enums']['place_source'];
          tags: string[] | null;
          timings: Json | null;
          updated_at: string | null;
        };
        Insert: {
          address?: string | null;
          area?: string | null;
          avg_cost_inr?: number | null;
          booking_url?: string | null;
          category: Database['public']['Enums']['place_category'];
          city: string;
          cover_url?: string | null;
          created_at?: string | null;
          description?: string | null;
          external_ref?: string | null;
          id?: string;
          is_active?: boolean | null;
          lat?: number | null;
          lng?: number | null;
          moods?: Database['public']['Enums']['mood_tag'][] | null;
          name: string;
          price_level?: number | null;
          rating?: number | null;
          source?: Database['public']['Enums']['place_source'];
          tags?: string[] | null;
          timings?: Json | null;
          updated_at?: string | null;
        };
        Update: {
          address?: string | null;
          area?: string | null;
          avg_cost_inr?: number | null;
          booking_url?: string | null;
          category?: Database['public']['Enums']['place_category'];
          city?: string;
          cover_url?: string | null;
          created_at?: string | null;
          description?: string | null;
          external_ref?: string | null;
          id?: string;
          is_active?: boolean | null;
          lat?: number | null;
          lng?: number | null;
          moods?: Database['public']['Enums']['mood_tag'][] | null;
          name?: string;
          price_level?: number | null;
          rating?: number | null;
          source?: Database['public']['Enums']['place_source'];
          tags?: string[] | null;
          timings?: Json | null;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          city: string | null;
          couple_id: string | null;
          created_at: string | null;
          display_name: string | null;
          id: string;
          onboarded_at: string | null;
          pairing_skipped_at: string | null;
          updated_at: string | null;
        };
        Insert: {
          avatar_url?: string | null;
          city?: string | null;
          couple_id?: string | null;
          created_at?: string | null;
          display_name?: string | null;
          id: string;
          onboarded_at?: string | null;
          pairing_skipped_at?: string | null;
          updated_at?: string | null;
        };
        Update: {
          avatar_url?: string | null;
          city?: string | null;
          couple_id?: string | null;
          created_at?: string | null;
          display_name?: string | null;
          id?: string;
          onboarded_at?: string | null;
          pairing_skipped_at?: string | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'profiles_couple_id_fkey';
            columns: ['couple_id'];
            isOneToOne: false;
            referencedRelation: 'couples';
            referencedColumns: ['id'];
          },
        ];
      };
      redeem_attempts: {
        Row: {
          attempted_at: string;
          id: number;
          user_id: string;
        };
        Insert: {
          attempted_at?: string;
          id?: never;
          user_id: string;
        };
        Update: {
          attempted_at?: string;
          id?: never;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'redeem_attempts_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      swipes: {
        Row: {
          created_at: string | null;
          decision: Database['public']['Enums']['swipe_decision'];
          id: string;
          place_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string | null;
          decision: Database['public']['Enums']['swipe_decision'];
          id?: string;
          place_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string | null;
          decision?: Database['public']['Enums']['swipe_decision'];
          id?: string;
          place_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'swipes_place_id_fkey';
            columns: ['place_id'];
            isOneToOne: false;
            referencedRelation: 'places';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'swipes_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      wishlist: {
        Row: {
          both_liked_at: string | null;
          couple_id: string | null;
          created_at: string | null;
          created_by: string | null;
          id: string;
          place_id: string;
          status: Database['public']['Enums']['item_status'] | null;
        };
        Insert: {
          both_liked_at?: string | null;
          couple_id?: string | null;
          created_at?: string | null;
          created_by?: string | null;
          id?: string;
          place_id: string;
          status?: Database['public']['Enums']['item_status'] | null;
        };
        Update: {
          both_liked_at?: string | null;
          couple_id?: string | null;
          created_at?: string | null;
          created_by?: string | null;
          id?: string;
          place_id?: string;
          status?: Database['public']['Enums']['item_status'] | null;
        };
        Relationships: [
          {
            foreignKeyName: 'wishlist_couple_id_fkey';
            columns: ['couple_id'];
            isOneToOne: false;
            referencedRelation: 'couples';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'wishlist_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'wishlist_place_id_fkey';
            columns: ['place_id'];
            isOneToOne: false;
            referencedRelation: 'places';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      current_couple_id: { Args: never; Returns: string };
      delete_account: { Args: never; Returns: undefined };
      expire_old_wishlist: { Args: never; Returns: number };
      get_deck_for_user: {
        Args: {
          p_city?: string;
          p_moods?: string[];
          p_price_level?: number;
          p_user_id: string;
        };
        Returns: {
          address: string | null;
          area: string | null;
          avg_cost_inr: number | null;
          booking_url: string | null;
          category: Database['public']['Enums']['place_category'];
          city: string;
          cover_url: string | null;
          created_at: string | null;
          description: string | null;
          external_ref: string | null;
          id: string;
          is_active: boolean | null;
          lat: number | null;
          lng: number | null;
          moods: Database['public']['Enums']['mood_tag'][] | null;
          name: string;
          price_level: number | null;
          rating: number | null;
          source: Database['public']['Enums']['place_source'];
          tags: string[] | null;
          timings: Json | null;
          updated_at: string | null;
        }[];
        SetofOptions: {
          from: '*';
          to: 'places';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      get_unlogged_past_calendar_item: {
        Args: { p_couple_id: string };
        Returns: {
          couple_id: string | null;
          created_at: string | null;
          created_by: string;
          deleted_at: string | null;
          ends_at: string | null;
          id: string;
          notes: string | null;
          place_id: string | null;
          starts_at: string;
          status: string | null;
          title: string;
          type: string;
          updated_at: string | null;
        }[];
        SetofOptions: {
          from: '*';
          to: 'calendar_items';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      get_wishlist_for_user: {
        Args: { p_user_id: string };
        Returns: {
          both_liked: boolean;
          id: string;
          liked_at: string;
          place: Json;
          place_id: string;
        }[];
      };
      merge_solo_data_on_pair: { Args: never; Returns: number };
      redeem_invite_code: { Args: { p_code: string }; Returns: string };
      sign_media_urls: {
        Args: { p_paths: string[] };
        Returns: {
          path: string;
          signed_url: string;
        }[];
      };
      unpair_me: { Args: never; Returns: undefined };
      view_daily_snap: { Args: { p_snap_id: string }; Returns: boolean };
    };
    Enums: {
      couple_status: 'pending' | 'active';
      item_status: 'planned' | 'done' | 'cancelled';
      mood_tag:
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
      place_category:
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
      place_source: 'manual' | 'google_places' | 'import';
      swipe_decision: 'like' | 'pass' | 'superlike';
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema['CompositeTypes'] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      couple_status: ['pending', 'active'],
      item_status: ['planned', 'done', 'cancelled'],
      mood_tag: [
        'romantic',
        'budget',
        'luxury',
        'adventure',
        'nature',
        'nightlife',
        'indoor',
        'outdoor',
        'trending',
        'chill',
        'foodie',
      ],
      place_category: [
        'restaurant',
        'cafe',
        'resort',
        'art_cafe',
        'pottery',
        'adventure',
        'movie',
        'workshop',
        'event',
        'live_music',
        'festival',
        'attraction',
        'experience',
        'other',
      ],
      place_source: ['manual', 'google_places', 'import'],
      swipe_decision: ['like', 'pass', 'superlike'],
    },
  },
} as const;

/*
 * Hand-written alias exports. The `supabase gen types` regeneration keeps
 * these row/enum types reachable through `Database[...]` / `Tables<...>` but
 * drops the short aliases the app code imports. They are re-declared here
 * against the generated schema so both stay in sync forever.
 * (Restored 2026-08-10 — a regeneration dropped them and broke `tsc`.)
 */

export type PlaceCategory = Database['public']['Enums']['place_category'];

export type MoodTag = Database['public']['Enums']['mood_tag'];

export type PlaceSource = Database['public']['Enums']['place_source'];

export type PlaceRow = Tables<'places'>;

export type PlaceImageRow = Tables<'place_images'>;

export type ProfileRow = Tables<'profiles'>;

export type CoupleStatus = Database['public']['Enums']['couple_status'];

export type CoupleRow = Tables<'couples'>;

export type InviteCodeRow = Tables<'invite_codes'>;

export type SwipeDecision = Database['public']['Enums']['swipe_decision'];

export type SwipeRow = Tables<'swipes'>;

export type ItemStatus = Database['public']['Enums']['item_status'];

export type CalendarItemRow = Tables<'calendar_items'>;

export type MemoryRow = Tables<'memories'>;

export type MemoryMediaRow = Tables<'memory_media'>;

export type DailySnapRow = Tables<'daily_snaps'>;

export type WishlistRow = Tables<'wishlist'>;
