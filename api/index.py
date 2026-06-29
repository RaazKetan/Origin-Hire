"""Vercel Python entrypoint (optional serverless deploy).

For v1-scale streaming chat, a container deploy (Cloud Run / Fly) is preferred —
see README "Scaling". This entry exists for quick preview deploys.
"""

import os
import sys

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_BACKEND_DIR = os.path.join(_REPO_ROOT, "backend")
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from app.main import app  # noqa: E402

__all__ = ["app"]
