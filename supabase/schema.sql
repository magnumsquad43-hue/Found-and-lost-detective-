-- Enable pgvector extension for 768-dim Gemini embeddings
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Strict state enums
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'item_status') THEN
    CREATE TYPE item_status AS ENUM (
      'INDEXED',
      'SEARCHING',
      'CLAIMED',
      'RECOVERED'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'claim_status') THEN
    CREATE TYPE claim_status AS ENUM (
      'MATCH_PENDING',
      'VERIFYING',
      'VERIFIED',
      'DISPUTED',
      'REJECTED',
      'AWAITING_DROPOFF',
      'AT_DESK',
      'RECOVERED'
    );
  END IF;
END
$$;

-- Blackboard Table 1: Lost & Found Items
CREATE TABLE IF NOT EXISTS items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT NOT NULL CHECK (type IN ('LOST', 'FOUND')),
  user_id TEXT NOT NULL,
  category TEXT NOT NULL,
  public_features TEXT NOT NULL,
  hidden_traits JSONB NOT NULL DEFAULT '[]'::jsonb,
  embedding vector(768),
  zone_name TEXT NOT NULL,
  zone_lat FLOAT8 NOT NULL,
  zone_lng FLOAT8 NOT NULL,
  event_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status item_status NOT NULL DEFAULT 'INDEXED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Vector index for cosine similarity lookups (HNSW keeps 100% recall on small tables)
CREATE INDEX IF NOT EXISTS items_embedding_cosine_idx
  ON items USING hnsw (embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS items_type_category_status_idx
  ON items (type, category, status);

-- Blackboard Table 2: Claims & Agent Verification State
CREATE TABLE IF NOT EXISTS claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lost_item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  found_item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  match_score NUMERIC NOT NULL,
  verification_confidence NUMERIC NOT NULL DEFAULT 0,
  turn_count INT NOT NULL DEFAULT 0,
  chat_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  safe_zone_name TEXT,
  dropoff_qr TEXT,
  pickup_otp TEXT,
  status claim_status NOT NULL DEFAULT 'MATCH_PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS claims_lost_item_idx ON claims (lost_item_id);
CREATE INDEX IF NOT EXISTS claims_found_item_idx ON claims (found_item_id);

-- Prevent duplicate claim rows for the same lost+found pair
CREATE UNIQUE INDEX IF NOT EXISTS unique_claim_pair_idx
  ON claims (lost_item_id, found_item_id);

-- CRITICAL DB GUARDRAIL:
-- Prevents simultaneous claimants from claiming/verifying the same found item.
CREATE UNIQUE INDEX IF NOT EXISTS one_verified_claim_per_item
  ON claims (found_item_id)
  WHERE status IN ('VERIFIED', 'AWAITING_DROPOFF', 'AT_DESK', 'RECOVERED');

-- Bidirectional pgvector + causal time RPC
CREATE OR REPLACE FUNCTION match_opposite_items(
  query_embedding vector(768),
  target_type TEXT,
  target_category TEXT,
  ref_timestamp TIMESTAMPTZ
)
RETURNS TABLE (
  id UUID,
  type TEXT,
  user_id TEXT,
  category TEXT,
  public_features TEXT,
  hidden_traits JSONB,
  zone_name TEXT,
  zone_lat FLOAT8,
  zone_lng FLOAT8,
  event_timestamp TIMESTAMPTZ,
  status item_status,
  created_at TIMESTAMPTZ,
  cosine_distance FLOAT8
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    i.id,
    i.type,
    i.user_id,
    i.category,
    i.public_features,
    i.hidden_traits,
    i.zone_name,
    i.zone_lat,
    i.zone_lng,
    i.event_timestamp,
    i.status,
    i.created_at,
    (i.embedding <=> query_embedding)::FLOAT8 AS cosine_distance
  FROM items i
  WHERE i.type = target_type
    AND LOWER(i.category) = LOWER(target_category)
    AND i.embedding IS NOT NULL
    AND i.status <> 'RECOVERED'
    AND (
      (target_type = 'FOUND' AND i.event_timestamp >= ref_timestamp - INTERVAL '30 minutes')
      OR
      (target_type = 'LOST' AND i.event_timestamp <= ref_timestamp + INTERVAL '30 minutes')
    )
  ORDER BY i.embedding <=> query_embedding ASC
  LIMIT 3;
$$;

-- Ensure Supabase API roles have permissions on Blackboard tables & RPC
ALTER TABLE items DISABLE ROW LEVEL SECURITY;
ALTER TABLE claims DISABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL ON TABLE items, claims TO postgres, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION match_opposite_items(vector(768), TEXT, TEXT, TIMESTAMPTZ)
  TO postgres, anon, authenticated, service_role;

-- Enable Supabase Realtime on Blackboard tables (idempotent)
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE items, claims;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END
$$;
