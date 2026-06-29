"""Conversational planner.

One Gemini call per turn maps the running conversation → an updated SearchSpec
+ a short reply. We then run the deterministic search ourselves. This keeps the
LLM in charge of *intent* and our code in charge of *retrieval* (controllable,
no tool round-trip fragility).
"""

import json
from typing import List

from sqlalchemy.orm import Session

from app import llm, models
from app.schemas import CandidateCard, SearchSpec
from app.search import search_candidates

_SYSTEM = """You are a recruiting assistant for hiring managers. The HR describes
who they want to hire — often by pasting a job description, then refining in chat
("only seniors", "exclude blockchain", "must know Kubernetes", "more like the 2nd one").

Your job each turn: update the SEARCH SPEC to reflect everything said so far, and
write a short, friendly reply (1-2 sentences). Do NOT invent candidates — the system
runs the search from your spec and shows the cards.

Return ONLY a JSON object with this shape:
{
  "reply": "short message to the HR",
  "should_search": true,
  "search_spec": {
    "semantic_query": "natural-language gist of the ideal candidate / role",
    "must_have_skills": ["..."],
    "nice_to_have_skills": ["..."],
    "exclude_skills": ["..."],
    "min_experience": null,
    "max_experience": null,
    "location": null,
    "like_candidate_id": null,
    "limit": 20
  }
}

Rules:
- Always return the FULL spec reflecting the WHOLE conversation, not just the latest change.
- Carry forward prior constraints unless the HR changes them.
- "more like #N" / "similar to <name>": set like_candidate_id to that candidate's id
  (ids are given in CURRENT RESULTS) and keep should_search true.
- Pure chit-chat or a clarifying question with no new constraints: should_search=false.
- Keep semantic_query rich — it drives the vector search.
"""


def _history(conversation: models.HRConversation) -> str:
    lines = []
    for m in conversation.messages[-10:]:
        lines.append(f"{m.role.upper()}: {m.content}")
    return "\n".join(lines)


def _current_results(conversation: models.HRConversation) -> str:
    for m in reversed(conversation.messages):
        if m.role == "assistant" and m.candidate_results:
            return ", ".join(
                f"#{c['id']}={c.get('name')}" for c in m.candidate_results[:10]
            )
    return "(none yet)"


def run_turn(
    db: Session, conversation: models.HRConversation, user_message: str
) -> tuple[str, List[CandidateCard], SearchSpec]:
    current_spec = conversation.search_spec or SearchSpec().model_dump()

    contents = (
        f"CONVERSATION SO FAR:\n{_history(conversation)}\n\n"
        f"CURRENT SPEC:\n{json.dumps(current_spec)}\n\n"
        f"CURRENT RESULTS (id=name):\n{_current_results(conversation)}\n\n"
        f"NEW HR MESSAGE:\n{user_message}"
    )

    plan = llm.generate_json(_SYSTEM, contents)

    # Robust fallback: bad/empty/rate-limited LLM output → keep prior spec, still search.
    try:
        spec = SearchSpec(**{**current_spec, **(plan.get("search_spec") or {})})
    except Exception:
        spec = SearchSpec(**current_spec)

    # If the planner gave us nothing to rank by, fall back to embedding the raw
    # message (the JD) directly so we still return ranked candidates even when
    # the planning LLM is unavailable / rate-limited.
    if not spec.semantic_query.strip() and not spec.like_candidate_id:
        spec.semantic_query = user_message[:2000]

    degraded = not plan
    reply = plan.get("reply") or (
        "The planner was rate-limited, so I ranked candidates straight from your "
        "description. Add your own GEMINI_API_KEY for skill-aware refinement."
        if degraded else "Here are the closest matches I found."
    )
    should_search = plan.get("should_search", True)

    cards = search_candidates(db, spec) if should_search else []
    return reply, cards, spec
