# HR Talent Match

A recruiter platform: a hiring manager **chats** with an agent — pastes a job
description, then refines in natural language ("only seniors", "exclude
blockchain", "more like #3") — and gets back **ranked candidate cards**, with
**filter chips** bound to the same search the chat drives.

Candidates come from the **shared `candidates` table** (same DB as the Origin
platform), so profiles already in Origin are matchable here. This repo is a
separate app; it reads that table and owns its own `hr_*` tables.

## How it works

- **Agent** (`app/agent.py`): one Gemini call per turn maps the conversation →
  a structured `SearchSpec` + a short reply. Our code runs the search
  deterministically (controllable, no tool round-trip fragility).
- **Search** (`app/search.py`): hybrid filtered ANN. Structured filters
  (experience, location, skills) in SQL + pgvector HNSW vector ranking, blended
  `0.7·semantic + 0.3·skill_overlap`. SQLite falls back to in-Python cosine.
- **`SearchSpec` is the single source of truth** — chat writes it, filter chips
  write it. Chip edits hit `/chat/filter` (no LLM); chat turns hit `/chat` (SSE).

## Run locally

```bash
# Backend
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # set GEMINI_API_KEY, SECRET_KEY
# DATABASE_URL unset → reads Origin's seeded SQLite at ../Conekt/origin.db
uvicorn app.main:app --reload --port 8000

# Frontend (new terminal)
cd frontend && npm install && npm run dev   # http://localhost:5173 (proxies /api)
```

Register an HR account in the UI, paste a JD, and refine in chat.

## Tests

```bash
cd backend && source .venv/bin/activate
python -m app.tests.test_search      # scoring + hybrid search self-checks
```

## Production / scaling (millions of candidates × millions of HRs)

1. **Point `DATABASE_URL` at the shared Postgres** (same as Origin).
2. **Apply the ANN indexes once** (the load-bearing scale fix):
   ```bash
   psql "$DATABASE_URL" -f backend/migrations/001_ann_indexes.sql
   ```
   This adds an HNSW index over `candidate_vector::halfvec(3072)`. Without it,
   vector search is a full table scan — fine for the seed data, fatal at
   millions. (pgvector's plain HNSW caps at 2000 dims; halfvec lifts that to
   4000, so our 3072-dim vectors become indexable.) Verify with
   `EXPLAIN ANALYZE` — expect `Index Scan using idx_candidates_vec_hnsw`.
3. **Deploy the API on autoscaling containers** (Cloud Run / Fly / ECS) behind a
   load balancer, with a **connection pooler** (PgBouncer / Supabase pooler) so
   N replicas don't exhaust Postgres. The included `api/index.py` + `vercel.json`
   support a quick serverless preview, but streaming chat prefers containers.
4. **Add Redis** for active conversation state, a query-embedding cache (same JD
   text ⇒ skip re-embedding), and per-HR rate limiting.
5. **Escalation (>~30–50M vectors / very high QPS):** move vectors to a dedicated
   store (Qdrant / Pinecone / Vertex Vector Search), keep metadata in Postgres.

### Known v1 simplifications
- Chat streams coarse SSE events (status → spec → results → message), not
  per-token. Token streaming can layer on later.
- `must_have` / `exclude` skill filtering happens in Python over the top-k ANN
  rows. For hard skill pre-filtering at scale, add a normalized lowercased-skills
  GIN filter in `_pg_ann`.
- Auth is a minimal HR JWT login; harden (email verify, per-HR limits) before
  real "millions of HRs".
