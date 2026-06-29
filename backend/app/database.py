"""DB engine. Connects to the same Postgres as Origin in prod, SQLite locally.

Adapted from Origin's database.py — same URL normalization so the two apps
read the identical `candidates` table.
"""

from sqlalchemy import create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker

from app import config

DATABASE_URL = config.DATABASE_URL

if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = "postgresql://" + DATABASE_URL[len("postgres://") :]

if DATABASE_URL.startswith("postgresql"):
    from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

    _allowed = {
        "sslmode", "connect_timeout", "application_name", "options",
        "keepalives", "keepalives_idle", "keepalives_interval",
        "keepalives_count", "channel_binding", "gssencmode",
    }
    _p = urlsplit(DATABASE_URL)
    _q = [(k, v) for k, v in parse_qsl(_p.query) if k in _allowed]
    DATABASE_URL = urlunsplit((_p.scheme, _p.netloc, _p.path, urlencode(_q), _p.fragment))

is_postgres = DATABASE_URL.startswith("postgresql")

if is_postgres:
    # Behind a pgbouncer pooler in prod (Supabase/Neon). pool_pre_ping guards
    # against pooler-recycled connections. Per-instance pool stays small so N
    # app replicas don't exhaust Postgres — see README "Scaling".
    engine = create_engine(
        DATABASE_URL, pool_size=5, max_overflow=10, pool_pre_ping=True, echo=False
    )

    @event.listens_for(engine, "connect")
    def _enable_vector(dbapi_conn, _record):
        try:
            with dbapi_conn.cursor() as cur:
                cur.execute("CREATE EXTENSION IF NOT EXISTS vector")
        except Exception as e:  # pooled connections can't CREATE EXTENSION; fine
            print(f"[db] CREATE EXTENSION vector skipped: {e}")
else:
    engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})

SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
