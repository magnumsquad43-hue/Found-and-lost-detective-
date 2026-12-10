export type ItemType = "LOST" | "FOUND";

export type ItemStatus = "INDEXED" | "SEARCHING" | "CLAIMED" | "RECOVERED";

export type ClaimStatus =
  | "MATCH_PENDING"
  | "VERIFYING"
  | "VERIFIED"
  | "DISPUTED"
  | "REJECTED"
  | "AWAITING_DROPOFF"
  | "AT_DESK"
  | "RECOVERED";

export type HiddenTrait = {
  category: string;
  secret_value: string;
};

export type GraderAudit = {
  matched_categories: string[];
  confidence: number;
  reasoning: string;
  untrusted_input_isolated: boolean;
  fallback_mode?: boolean;
};

export type ChatTurn = {
  role: "agent" | "user" | "system";
  content: string;
  timestamp: string;
  grader_audit?: GraderAudit;
  asked_categories?: string[];
};

export type ItemRow = {
  id: string;
  type: ItemType;
  user_id: string;
  category: string;
  public_features: string;
  hidden_traits: HiddenTrait[];
  embedding: number[] | string | null;
  zone_name: string;
  zone_lat: number;
  zone_lng: number;
  event_timestamp: string;
  status: ItemStatus;
  created_at: string;
};

export type ClaimRow = {
  id: string;
  lost_item_id: string;
  found_item_id: string;
  match_score: number;
  verification_confidence: number;
  turn_count: number;
  chat_history: ChatTurn[];
  safe_zone_name: string | null;
  dropoff_qr: string | null;
  pickup_otp: string | null;
  status: ClaimStatus;
  created_at: string;
};

export type MatchedItemCandidate = {
  id: string;
  type: ItemType;
  user_id: string;
  category: string;
  public_features: string;
  hidden_traits: HiddenTrait[];
  zone_name: string;
  zone_lat: number;
  zone_lng: number;
  event_timestamp: string;
  status: ItemStatus;
  created_at: string;
  cosine_distance: number;
};

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "12";
  };
  public: {
    Tables: {
      items: {
        Row: ItemRow;
        Insert: {
          id?: string;
          type: ItemType;
          user_id: string;
          category: string;
          public_features: string;
          hidden_traits?: HiddenTrait[];
          embedding?: number[] | string | null;
          zone_name: string;
          zone_lat: number;
          zone_lng: number;
          event_timestamp?: string;
          status?: ItemStatus;
          created_at?: string;
        };
        Update: {
          id?: string;
          type?: ItemType;
          user_id?: string;
          category?: string;
          public_features?: string;
          hidden_traits?: HiddenTrait[];
          embedding?: number[] | string | null;
          zone_name?: string;
          zone_lat?: number;
          zone_lng?: number;
          event_timestamp?: string;
          status?: ItemStatus;
          created_at?: string;
        };
        Relationships: [];
      };
      claims: {
        Row: ClaimRow;
        Insert: {
          id?: string;
          lost_item_id: string;
          found_item_id: string;
          match_score: number;
          verification_confidence?: number;
          turn_count?: number;
          chat_history?: ChatTurn[];
          safe_zone_name?: string | null;
          dropoff_qr?: string | null;
          pickup_otp?: string | null;
          status?: ClaimStatus;
          created_at?: string;
        };
        Update: {
          id?: string;
          lost_item_id?: string;
          found_item_id?: string;
          match_score?: number;
          verification_confidence?: number;
          turn_count?: number;
          chat_history?: ChatTurn[];
          safe_zone_name?: string | null;
          dropoff_qr?: string | null;
          pickup_otp?: string | null;
          status?: ClaimStatus;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "claims_lost_item_id_fkey";
            columns: ["lost_item_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "claims_found_item_id_fkey";
            columns: ["found_item_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: Record<string, never>;
    Functions: {
      match_opposite_items: {
        Args: {
          query_embedding: number[] | string;
          target_type: ItemType;
          target_category: string;
          ref_timestamp: string;
        };
        Returns: MatchedItemCandidate[];
      };
    };
    Enums: {
      item_status: ItemStatus;
      claim_status: ClaimStatus;
    };
    CompositeTypes: Record<string, never>;
  };
};
