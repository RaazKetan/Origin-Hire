from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import config, models
from app.routers import auth as auth_router
from app.routers import chat as chat_router

# Create only our own tables; the shared `candidates` table is owned by Origin.
models.init_hr_tables()

app = FastAPI(title="HR Talent-Match API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

api = APIRouter(prefix=config.API_PREFIX)


@api.get("/health")
def health():
    return {"status": "ok"}


api.include_router(auth_router.router)
api.include_router(chat_router.router)
app.include_router(api)
