import hmac
import os

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from routers import itinerary

app = FastAPI(
    title="Travel Itinerary AI Engine",
    description="CSP 기반 사용자 맞춤형 여행 일정 추천 및 최적화 API",
    version="2.0.0"
)

# CORS 설정
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 라우터 연결 (prefix="/api/v1"이 내부 엔드포인트들에 공통 적용됨)
app.include_router(itinerary.router)


@app.middleware("http")
async def require_backend_api_key(request: Request, call_next):
    # Keep health checks and API documentation public; itinerary routes remain protected.
    if request.url.path in {"/", "/docs", "/openapi.json", "/redoc"}:
        return await call_next(request)

    expected_key = os.getenv("AI_SERVICE_API_KEY")
    if not expected_key:
        return JSONResponse(
            status_code=503,
            content={"detail": "AI service authentication is not configured."},
        )

    authorization = request.headers.get("Authorization", "")
    scheme, _, supplied_key = authorization.partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(supplied_key, expected_key):
        return JSONResponse(
            status_code=401,
            headers={"WWW-Authenticate": "Bearer"},
            content={"detail": "A valid backend API token is required."},
        )

    return await call_next(request)


@app.get("/")
def read_root():
    return {"message": "Travel Itinerary AI Engine API is running."}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)