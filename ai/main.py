from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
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


@app.get("/")
def read_root():
    return {"message": "Travel Itinerary AI Engine API is running."}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)