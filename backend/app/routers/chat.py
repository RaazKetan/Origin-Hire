"""HR chat + filter endpoints.

POST /chat   — conversational turn, streamed over SSE (spec → results → message).
POST /filter — direct filter-chip edit; re-runs search on the spec, no LLM.
GET  /conversations[/id] — history.
"""

import json
from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from starlette.responses import StreamingResponse

from app import agent, models
from app.auth import current_hr
from app.database import SessionLocal, get_db
from app.schemas import ChatRequest, FilterRequest, SearchSpec
from app.search import search_candidates

router = APIRouter(prefix="/chat", tags=["chat"])


def _sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def _get_conversation(db: Session, hr_id: int, conversation_id: int | None) -> models.HRConversation:
    if conversation_id:
        conv = (
            db.query(models.HRConversation)
            .filter(
                models.HRConversation.id == conversation_id,
                models.HRConversation.hr_user_id == hr_id,
            )
            .first()
        )
        if not conv:
            raise HTTPException(status_code=404, detail="Conversation not found")
        return conv
    conv = models.HRConversation(hr_user_id=hr_id, search_spec=SearchSpec().model_dump())
    db.add(conv)
    db.commit()
    db.refresh(conv)
    return conv


@router.post("")
def chat(body: ChatRequest, hr: models.HRUser = Depends(current_hr)):
    hr_id = hr.id

    def stream():
        db = SessionLocal()
        try:
            conv = _get_conversation(db, hr_id, body.conversation_id)
            yield _sse("conversation", {"conversation_id": conv.id})

            db.add(models.HRMessage(conversation_id=conv.id, role="user", content=body.message))
            db.commit()
            db.refresh(conv)

            yield _sse("status", {"state": "thinking"})

            reply, cards, spec = agent.run_turn(db, conv, body.message)
            card_dicts = [c.model_dump() for c in cards]

            conv.search_spec = spec.model_dump()
            if not conv.title:
                conv.title = body.message[:60]
            db.add(
                models.HRMessage(
                    conversation_id=conv.id,
                    role="assistant",
                    content=reply,
                    candidate_results=card_dicts,
                )
            )
            db.commit()

            yield _sse("spec", spec.model_dump())
            yield _sse("results", card_dicts)
            yield _sse("message", {"content": reply})
            yield _sse("done", {})
        except Exception as e:  # surface to the client instead of a silent hang
            yield _sse("error", {"detail": str(e)})
        finally:
            db.close()

    return StreamingResponse(stream(), media_type="text/event-stream")


@router.post("/filter")
def filter_search(
    body: FilterRequest,
    hr: models.HRUser = Depends(current_hr),
    db: Session = Depends(get_db),
):
    conv = _get_conversation(db, hr.id, body.conversation_id)
    conv.search_spec = body.spec.model_dump()
    db.commit()
    cards = search_candidates(db, body.spec)
    return {"conversation_id": conv.id, "spec": body.spec.model_dump(),
            "results": [c.model_dump() for c in cards]}


@router.get("/conversations")
def list_conversations(hr: models.HRUser = Depends(current_hr), db: Session = Depends(get_db)) -> List[dict]:
    convs = (
        db.query(models.HRConversation)
        .filter(models.HRConversation.hr_user_id == hr.id)
        .order_by(models.HRConversation.id.desc())
        .all()
    )
    return [{"id": c.id, "title": c.title or "Untitled search"} for c in convs]


@router.get("/conversations/{conversation_id}")
def get_conversation(
    conversation_id: int,
    hr: models.HRUser = Depends(current_hr),
    db: Session = Depends(get_db),
):
    conv = _get_conversation(db, hr.id, conversation_id)
    return {
        "id": conv.id,
        "title": conv.title,
        "spec": conv.search_spec,
        "messages": [
            {"role": m.role, "content": m.content, "results": m.candidate_results or []}
            for m in conv.messages
        ],
    }
