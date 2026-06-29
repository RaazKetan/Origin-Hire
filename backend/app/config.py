"""Central config. All sensitive values come from the environment."""

import os

from dotenv import load_dotenv

load_dotenv()

# --- Database (shared with Origin) ---
DATABASE_URL = (
    os.getenv("DATABASE_URL")
    or os.getenv("POSTGRES_URL")
    or "sqlite:///../Conekt/origin.db"  # local dev: reuse Origin's seeded SQLite
)

# --- Gemini ---
GEMINI_API_KEY = (os.getenv("GEMINI_API_KEY") or "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
EMBEDDING_MODEL = "gemini-embedding-001"
EMBEDDING_DIMS = 3072

# --- Auth ---
SECRET_KEY = os.getenv("SECRET_KEY", "dev-insecure-change-me")
JWT_ALGORITHM = "HS256"
ACCESS_TOKEN_TTL_MIN = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "720"))

# --- App ---
API_PREFIX = os.getenv("API_PREFIX", "/api")
CORS_ORIGINS = [
    o.strip()
    for o in os.getenv(
        "CORS_ORIGINS", "http://localhost:5173,http://localhost:3000"
    ).split(",")
    if o.strip()
]

# Scoring blend (candidates have no GitHub/portfolio signals → 2-way blend).
SEMANTIC_WEIGHT = float(os.getenv("SEMANTIC_WEIGHT", "0.7"))
SKILL_WEIGHT = float(os.getenv("SKILL_WEIGHT", "0.3"))
