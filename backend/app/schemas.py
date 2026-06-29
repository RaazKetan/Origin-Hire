"""Pydantic models. SearchSpec is the single source of truth that both the
chat agent and the UI filter chips read/write."""

from typing import List, Optional

from pydantic import BaseModel, Field


class SearchSpec(BaseModel):
    # Natural-language description of the ideal candidate / JD gist → embedded.
    semantic_query: str = ""
    must_have_skills: List[str] = Field(default_factory=list)
    nice_to_have_skills: List[str] = Field(default_factory=list)
    exclude_skills: List[str] = Field(default_factory=list)
    min_experience: Optional[int] = None
    max_experience: Optional[int] = None
    location: Optional[str] = None
    # "more like #N": rank by this candidate's vector instead of the query text.
    like_candidate_id: Optional[int] = None
    limit: int = 20


class CandidateCard(BaseModel):
    id: int
    name: str
    title: Optional[str] = None
    location: Optional[str] = None
    experience_years: Optional[int] = None
    skills: List[str] = Field(default_factory=list)
    summary: Optional[str] = None
    match_score: float  # 0-1 (UI ring math multiplies by 100)
    semantic_score: float  # 0-100
    skill_score: float  # 0-100


class ChatRequest(BaseModel):
    # Generous cap — a full job description is routinely several thousand chars.
    message: str = Field(..., min_length=1, max_length=20000)
    conversation_id: Optional[int] = None


class FilterRequest(BaseModel):
    """Direct filter-chip edit — bypasses the LLM, re-runs search on the spec."""

    conversation_id: int
    spec: SearchSpec
