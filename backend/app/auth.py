"""Minimal HR auth (JWT + bcrypt). Same shape as Origin; enough for v1.

Scale note: at "millions of HRs" move rate-limiting to per-HR keys (the limiter
already keys on identity below) and put sessions behind Redis — see README.
"""

from datetime import datetime, timedelta, timezone

import bcrypt
from fastapi import Depends, HTTPException
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from sqlalchemy.orm import Session

from app import config, models
from app.database import get_db

oauth2 = OAuth2PasswordBearer(tokenUrl=f"{config.API_PREFIX}/auth/login")


def hash_password(p: str) -> str:
    # bcrypt hard-caps at 72 bytes; truncate explicitly to avoid a ValueError.
    return bcrypt.hashpw(p.encode()[:72], bcrypt.gensalt()).decode()


def verify_password(p: str, h: str) -> bool:
    return bcrypt.checkpw(p.encode()[:72], h.encode())


def create_token(hr_id: int) -> str:
    exp = datetime.now(timezone.utc) + timedelta(minutes=config.ACCESS_TOKEN_TTL_MIN)
    return jwt.encode(
        {"sub": str(hr_id), "exp": exp}, config.SECRET_KEY, algorithm=config.JWT_ALGORITHM
    )


def current_hr(
    token: str = Depends(oauth2), db: Session = Depends(get_db)
) -> models.HRUser:
    try:
        payload = jwt.decode(
            token, config.SECRET_KEY, algorithms=[config.JWT_ALGORITHM]
        )
        hr_id = int(payload["sub"])
    except (JWTError, KeyError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid token")
    hr = db.query(models.HRUser).filter(models.HRUser.id == hr_id).first()
    if not hr:
        raise HTTPException(status_code=401, detail="HR user not found")
    return hr
