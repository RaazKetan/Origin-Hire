"""Pure scoring functions. No DB, no network — unit-tested in tests/test_search.py.

Logic lifted from Origin (calculate_skill_overlap, cosine, the weighted blend),
trimmed to the 2 signals candidates actually carry: semantic + skill overlap.
"""

import math

from app import config


def cosine_similarity(a, b) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    ma = math.sqrt(sum(x * x for x in a))
    mb = math.sqrt(sum(x * x for x in b))
    if ma == 0 or mb == 0:
        return 0.0
    return dot / (ma * mb)


def skill_overlap(wanted: list[str], have: list[str]) -> float:
    """% of wanted skills the candidate has. No skills wanted → neutral 0."""
    if not wanted:
        return 0.0
    if not have:
        return 0.0
    w = {s.lower() for s in wanted}
    h = {s.lower() for s in have}
    return len(w & h) / len(w) * 100.0


def blend(semantic: float, skill: float) -> float:
    """Final 0-100 match score. Weights are config-tunable."""
    return round(config.SEMANTIC_WEIGHT * semantic + config.SKILL_WEIGHT * skill, 2)
