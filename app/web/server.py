from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from ..config import Config
from ..llm.client import build_client
from ..store import Store
from ..pipeline import ingest, analyze

app = FastAPI()
#静态挂载和根路径
STATIC_DIR = Path(__file__).parent / "static"
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

store = Store("test.db", "TEST")
client = build_client(Config())

class ItemCreate(BaseModel):
    url: str | None = None
    text: str | None = None
    title: str | None = None


@app.get("/")
def home():
    return FileResponse(STATIC_DIR / "index.html")

@app.get("/api/config")
def list_config():
    config = Config()
    # 上报实际生效的配置：缺 Key 时 build_client 已降级为 mock，
    # 若仍报 openai，前端会把"规则模拟"误显示成真实模型
    return config.get_config_effective()

@app.get("/api/items")
def list_items(q: str = "", category: str = "", tag: str = "", limit: int = 200):
    return store.list(q, category, tag, limit)

@app.get("/api/stats")
def stats():
    return store.stats()

@app.get("/api/categories")
def categories():
    return store.categories()

@app.get("/api/tags")
def get_tags(limit: int = 60):
    return (store.tags())[:limit]

@app.get("/api/items/{item_id}")
def get_item(item_id: int):
    item = store.get(item_id)
    if item is None:
        return JSONResponse(content={"error": "not found"}, status_code=404)
    return item

@app.post("/api/items")
def create_item(payload: ItemCreate):
    source = payload.url or payload.text

    if not source or not source.strip():
        return JSONResponse(content='输入为空',status_code=400)

    item_id, code = ingest(store, source, client)
 
    return JSONResponse(content=store.get(item_id), status_code=code)

@app.post("/api/items/{item_id}/reanalyze")
def reanalyze(item_id: int):
    item = store.get(item_id)
    if item is None:
        return JSONResponse(content={"error": "not found"}, status_code=404)
    temp_id, status = analyze(store, item_id, client)
    return JSONResponse(content=store.get(temp_id), status_code=status)

@app.delete("/api/items/{item_id}")
def delete(item_id: int):
    stats = store.delete(item_id)
    if not stats:
        return JSONResponse(content={"error": "not found"}, status_code=404)
    return Response(status_code=204)