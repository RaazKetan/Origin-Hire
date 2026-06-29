"""Gemini client: text generation, JSON generation, embeddings.

Same google-genai SDK Origin uses. The agent calls `generate_json` to plan a
turn; `embed` turns a query/JD into a vector for ANN search.
"""

import json
from typing import Optional

from google import genai
from google.genai import types

from app import config

_client = genai.Client(api_key=config.GEMINI_API_KEY) if config.GEMINI_API_KEY else None


def _require_client():
    if _client is None:
        raise RuntimeError("GEMINI_API_KEY is not set.")
    return _client


def embed(text: str, task_type: str = "RETRIEVAL_QUERY") -> list[float]:
    """Embed one string. HR queries use RETRIEVAL_QUERY; stored docs use
    RETRIEVAL_DOCUMENT (candidates were embedded that way by Origin)."""
    resp = _require_client().models.embed_content(
        model=config.EMBEDDING_MODEL,
        contents=text,
        config=types.EmbedContentConfig(task_type=task_type),
    )
    return list(resp.embeddings[0].values)


def generate_json(system: str, contents, model: Optional[str] = None) -> dict:
    """Generate and parse a JSON object. Returns {} on ANY failure (parse error,
    quota/429, network) so the caller can fall back to a heuristic spec instead
    of hard-failing the whole search."""
    try:
        resp = _require_client().models.generate_content(
            model=model or config.GEMINI_MODEL,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=system,
                response_mime_type="application/json",
                temperature=0.2,
            ),
        )
        raw = (resp.text or "").strip()
        out = json.loads(raw)
        return out if isinstance(out, dict) else {}
    except Exception as e:  # quota/429, parse error, network — degrade gracefully
        print(f"[llm] generate_json fell back ({type(e).__name__}): {str(e)[:120]}")
        return {}
