from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr
from sqlalchemy.orm import Session

from app import auth, models
from app.database import get_db

router = APIRouter(prefix="/auth", tags=["auth"])


class RegisterRequest(BaseModel):
    email: EmailStr
    name: str
    password: str
    company: str | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    name: str


@router.post("/register", response_model=TokenResponse)
def register(body: RegisterRequest, db: Session = Depends(get_db)):
    if db.query(models.HRUser).filter(models.HRUser.email == body.email).first():
        raise HTTPException(status_code=400, detail="Email already registered")
    hr = models.HRUser(
        email=body.email,
        name=body.name,
        company=body.company,
        password_hash=auth.hash_password(body.password),
    )
    db.add(hr)
    db.commit()
    db.refresh(hr)
    return TokenResponse(access_token=auth.create_token(hr.id), name=hr.name)


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest, db: Session = Depends(get_db)):
    hr = db.query(models.HRUser).filter(models.HRUser.email == body.email).first()
    if not hr or not auth.verify_password(body.password, hr.password_hash):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    return TokenResponse(access_token=auth.create_token(hr.id), name=hr.name)
