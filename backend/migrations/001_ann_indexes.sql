-- ANN + filter indexes on the shared `candidates` table.
-- Additive and Origin-compatible: no column changes, Origin keeps using the
-- vector(3072) column unchanged. Run once against the shared Postgres.
--
-- Why halfvec: pgvector's HNSW/IVFFlat index caps at 2000 dims, but our vectors
-- are 3072-dim. halfvec (pgvector >= 0.7) supports HNSW up to 4000 dims at ~half
-- the storage with negligible recall loss. We index a cast expression so the
-- base column is untouched.

CREATE EXTENSION IF NOT EXISTS vector;

-- HNSW over the cast-to-halfvec vector. CONCURRENTLY avoids locking the table
-- while Origin keeps writing. (Run outside a transaction block.)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_candidates_vec_hnsw
  ON candidates
  USING hnsw ((candidate_vector::halfvec(3072)) halfvec_cosine_ops);

-- Filter support. idx_candidate_skills (GIN on skills) already exists in Origin.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_candidates_location
  ON candidates (location);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_candidates_exp_active
  ON candidates (experience_years, is_active);

-- Recall/latency knob for HNSW search (raise for better recall, lower for speed):
--   SET hnsw.ef_search = 100;
-- And to let filters + ANN compose without dropping matches:
--   SET hnsw.iterative_scan = relaxed_order;   -- pgvector >= 0.8
