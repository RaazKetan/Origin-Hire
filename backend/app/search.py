"""Hybrid filtered ANN search — the load-bearing piece.

Postgres: structured filters in SQL (indexed) + pgvector HNSW ORDER BY (halfvec
expression index, see migrations/001_ann_indexes.sql). Scales to millions.
SQLite: in-Python cosine over the filtered set (local dev / tests only).
"""

from typing import List, Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import models, scoring
from app.database import is_postgres
from app.schemas import CandidateCard, SearchSpec

# Pull extra rows past the requested limit so skill re-scoring and exclude
# filtering have room to reorder without starving the result set.
_OVERFETCH = 5


def _vector_literal(vec: List[float]) -> str:
    return "[" + ",".join(str(x) for x in vec) + "]"


def _query_vector(db: Session, spec: SearchSpec) -> Optional[List[float]]:
    """The vector to rank by: a referenced candidate ('more like #N') wins,
    else embed the semantic query, else None (filter-only search)."""
    if spec.like_candidate_id:
        row = (
            db.query(models.Candidate.candidate_vector)
            .filter(models.Candidate.id == spec.like_candidate_id)
            .first()
        )
        if row and row[0]:
            return list(row[0])
    if spec.semantic_query.strip():
        from app import llm

        try:
            return llm.embed(spec.semantic_query, task_type="RETRIEVAL_QUERY")
        except Exception as e:  # quota/429/network → fall back to filter-only ranking
            print(f"[search] embed fell back ({type(e).__name__}): {str(e)[:120]}")
            return None
    return None


def _wanted_skills(spec: SearchSpec) -> List[str]:
    return [*spec.must_have_skills, *spec.nice_to_have_skills]


def _passes_filters(c, spec: SearchSpec) -> bool:
    exp = c.experience_years
    if spec.min_experience is not None and (exp is None or exp < spec.min_experience):
        return False
    if spec.max_experience is not None and (exp is None or exp > spec.max_experience):
        return False
    if spec.location and (not c.location or spec.location.lower() not in c.location.lower()):
        return False
    skills_lower = {s.lower() for s in (c.skills or [])}
    if spec.exclude_skills and skills_lower & {s.lower() for s in spec.exclude_skills}:
        return False
    if spec.must_have_skills:
        # require ALL must-haves (hard filter)
        if not {s.lower() for s in spec.must_have_skills} <= skills_lower:
            return False
    return True


def _card(c, semantic: float, spec: SearchSpec) -> CandidateCard:
    skill = scoring.skill_overlap(_wanted_skills(spec), c.skills or [])
    final = scoring.blend(semantic, skill)
    return CandidateCard(
        id=c.id,
        name=c.name,
        title=c.title or c.current_role,
        location=c.location,
        experience_years=c.experience_years,
        skills=c.skills or [],
        summary=c.summary or "",
        match_score=round(final / 100.0, 4),
        semantic_score=round(semantic, 2),
        skill_score=round(skill, 2),
    )


def search_candidates(db: Session, spec: SearchSpec) -> List[CandidateCard]:
    qvec = _query_vector(db, spec)
    k = max(spec.limit * _OVERFETCH, spec.limit)
    if is_postgres and qvec is not None:
        rows = _pg_ann(db, qvec, spec, k)
    else:
        rows = _scan(db, qvec, spec, k)

    cards = [c for c in rows if c.match_score > 0 or qvec is None]
    cards.sort(key=lambda x: x.match_score, reverse=True)
    return cards[: spec.limit]


def _pg_ann(db: Session, qvec, spec: SearchSpec, k: int) -> List[CandidateCard]:
    """ANN ordering + cheap SQL filters in the DB; skill scoring in Python."""
    lit = _vector_literal(qvec)
    where = ["is_active = true"]
    params = {"q": lit, "k": k}
    if spec.min_experience is not None:
        where.append("experience_years >= :min_exp")
        params["min_exp"] = spec.min_experience
    if spec.max_experience is not None:
        where.append("experience_years <= :max_exp")
        params["max_exp"] = spec.max_experience
    if spec.location:
        where.append("location ILIKE :loc")
        params["loc"] = f"%{spec.location}%"
    sql = text(
        f"""
        SELECT id, name, title, current_role, location, experience_years,
               skills, summary,
               1 - (candidate_vector::halfvec(3072) <=> (:q)::halfvec(3072)) AS sim
        FROM candidates
        WHERE {" AND ".join(where)}
        ORDER BY candidate_vector::halfvec(3072) <=> (:q)::halfvec(3072)
        LIMIT :k
        """
    )
    out = []
    for r in db.execute(sql, params).mappings():
        if not _passes_filters(_Row(r), spec):
            continue
        out.append(_card(_Row(r), max(0.0, float(r["sim"])) * 100.0, spec))
    return out


def _scan(db: Session, qvec, spec: SearchSpec, k: int) -> List[CandidateCard]:
    """SQLite / filter-only fallback: filter in Python, cosine in Python."""
    candidates = (
        db.query(models.Candidate).filter(models.Candidate.is_active == True).all()  # noqa: E712
    )
    out = []
    for c in candidates:
        if not _passes_filters(c, spec):
            continue
        if qvec is not None and c.candidate_vector:
            semantic = scoring.cosine_similarity(qvec, list(c.candidate_vector)) * 100.0
        else:
            semantic = 0.0
        out.append(_card(c, semantic, spec))
    return out


class _Row:
    """Adapt a SQL row mapping to the attribute access _card/_passes_filters use."""

    def __init__(self, m):
        self.id = m["id"]
        self.name = m["name"]
        self.title = m["title"]
        self.current_role = m.get("current_role")
        self.location = m["location"]
        self.experience_years = m["experience_years"]
        self.skills = m["skills"]
        self.summary = m["summary"]
