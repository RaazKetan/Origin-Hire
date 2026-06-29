"""Assert-based self-check. Runs with plain `python -m app.tests.test_search`
from backend/. No Gemini key needed — uses the like_candidate_id path (stored
vectors) and filter-only search, so no embedding calls.
"""

import os

os.environ.setdefault("DATABASE_URL", "sqlite:///./_test_hrmatch.db")
os.environ.setdefault("GEMINI_API_KEY", "")

from app import scoring  # noqa: E402
from app.database import Base, SessionLocal, engine  # noqa: E402
from app import models  # noqa: E402
from app.schemas import SearchSpec  # noqa: E402
from app.search import search_candidates  # noqa: E402


def _reset():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    db = SessionLocal()
    rows = {
        "A": dict(skills=["python", "pytorch", "nlp"], experience_years=6,
                  location="New York", vec=[1, 0, 0, 0]),
        "B": dict(skills=["react", "javascript"], experience_years=2,
                  location="Seattle", vec=[0, 1, 0, 0]),
        "C": dict(skills=["python", "react"], experience_years=8,
                  location="Austin", vec=[1, 1, 0, 0]),
    }
    ids = {}
    for name, r in rows.items():
        c = models.Candidate(
            name=name, email=f"{name}@x.com", title="Engineer",
            skills=r["skills"], experience_years=r["experience_years"],
            location=r["location"], summary="s", candidate_vector=r["vec"],
            is_active=True,
        )
        db.add(c)
        db.commit()
        ids[name] = c.id
    db.close()
    return ids


def test_scoring():
    assert scoring.skill_overlap(["python", "react"], ["python", "go"]) == 50.0
    assert scoring.skill_overlap([], ["python"]) == 0.0
    assert scoring.cosine_similarity([1, 0], [1, 0]) == 1.0
    assert abs(scoring.cosine_similarity([1, 0], [1, 1]) - 0.7071) < 1e-3
    # blend monotonic in both inputs
    assert scoring.blend(80, 80) > scoring.blend(40, 80) > scoring.blend(40, 40)


def test_more_like_with_must_have():
    ids = _reset()
    db = SessionLocal()
    cards = search_candidates(
        db, SearchSpec(like_candidate_id=ids["A"], must_have_skills=["python"])
    )
    db.close()
    got = [c.id for c in cards]
    assert got == [ids["A"], ids["C"]], got  # B lacks python; A nearer than C


def test_experience_and_exclude_filters():
    ids = _reset()
    db = SessionLocal()
    cards = search_candidates(
        db,
        SearchSpec(
            like_candidate_id=ids["A"],
            min_experience=5,
            exclude_skills=["react"],
        ),
    )
    db.close()
    got = [c.id for c in cards]
    assert got == [ids["A"]], got  # C excluded (react), B excluded (exp<5)


def test_filter_only_no_vector():
    ids = _reset()
    db = SessionLocal()
    cards = search_candidates(db, SearchSpec(must_have_skills=["react"]))
    db.close()
    got = {c.id for c in cards}
    assert got == {ids["B"], ids["C"]}, got  # both have react, no semantic needed


if __name__ == "__main__":
    test_scoring()
    test_more_like_with_must_have()
    test_experience_and_exclude_filters()
    test_filter_only_no_vector()
    # tidy up the scratch sqlite file
    try:
        os.remove("./_test_hrmatch.db")
    except OSError:
        pass
    print("ok: all self-checks passed")
