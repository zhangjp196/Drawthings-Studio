"""一体化应用：FastAPI JSON API + 本地 vendor 的 Vue3 / Element Plus SPA（无构建、离线可用）。

品牌：Drawthings Studio。
两个功能：
- 漫画走向（连续生图）
- 短剧走向（连续出视频，参考上一视频末帧）
统一走一条流水线：一句话 -> 设定篇幅 -> 章节设定 -> 剧本编写 -> 单任务进行。

配置（LLM / DrawThings）由用户在页面管理，存 SQLite；项目创建时选择所用配置。
前端：static/spa（Vue3 + Element Plus UMD 本地引用），/api/* 为 JSON 接口，
其余路径返回 SPA 外壳（前端路由接管）。
界面支持中文 / English（前端 I18N 切换 + 后端按 Accept-Language 本地化错误文案）。
"""

import os

# 关闭 pydantic 的第三方插件加载：logfire 的 pydantic 插件会调用 inspect.getsource()，
# 在 PyInstaller 冻结环境中取不到源码会抛 OSError 导致启动崩溃；本应用不使用 pydantic 插件。
os.environ.setdefault("PYDANTIC_DISABLE_PLUGINS", "__all__")

import asyncio
import hashlib
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.middleware.gzip import GZipMiddleware

from config import data_dir
from config_store import ConfigStore
from db import SessionLocal, engine, get_db, init_db
from i18n import L
from paths import APP_NAME, env_int, resource_root
from services import api_comic, api_drama, api_maintenance, api_micro, api_tasks, port_util, task_manager
from services.agent import make_httpx_client
from services.api_common import (
    MEDIA_DIR,
    _dt_gen_fields,
    _dt_view,
    _json_body,
    _lang,
    _llm_view,
)
from services.llm_options import norm_context_length, norm_temperature
from services.logging_setup import setup_logging

setup_logging()  # 统一日志（LOG_LEVEL 控制；重复调用无副作用）

STATIC_ROOT = resource_root() / "static"

MAX_REQUEST_BODY = 64 * 1024 * 1024  # 请求体上限 64MB（容纳多张 base64 附图；超限直接拒绝）


@asynccontextmanager
async def _lifespan(app: FastAPI):
    """启动/关闭钩子：启动打印关键信息；关闭释放数据库连接池（进程退出更干净）。"""
    logging.getLogger("drawthings").info(
        "Drawthings Studio 启动：data=%s host=%s port=%s",
        data_dir,
        os.getenv("HOST", "127.0.0.1"),
        os.getenv("PORT", "8010"),
    )
    try:
        yield
    finally:
        try:
            await task_manager.shutdown()  # 取消后台任务（各自 finally 落库）
        except Exception:
            log = logging.getLogger("drawthings")
            log.warning("后台任务关闭时出错", exc_info=True)
        try:
            engine.dispose()
        except Exception:
            pass
        logging.getLogger("drawthings").info("Drawthings Studio 已关闭")


app = FastAPI(title=APP_NAME, lifespan=_lifespan)
app.add_middleware(GZipMiddleware, minimum_size=500)  # HTML/CSS/JS 压缩，减少传输体积
app.include_router(api_comic.router)  # 漫画 API（/api/comics/*）
app.include_router(api_drama.router)  # 短剧 API（/api/dramas/*）
app.include_router(api_micro.router)  # 微创作 API（/api/micro/*）
app.include_router(api_maintenance.router)  # 数据维护（/api/maintenance/*）
app.include_router(api_tasks.router)  # 全局任务中心（/api/tasks/*）

logger = logging.getLogger("drawthings")


@app.exception_handler(RequestValidationError)
async def _validation_error(request: Request, exc: RequestValidationError):
    """参数校验失败：统一返回本地化的 JSON，避免前端拿到结构化 detail 数组无法展示。"""
    return JSONResponse(
        status_code=422, content={"detail": L(_lang(request), "请求参数不合法", "Invalid request parameters")}
    )


@app.exception_handler(Exception)
async def _unhandled_error(request: Request, exc: Exception):
    """兜底：任何未捕获异常都返回 JSON（而非 HTML 纯文本），并记录堆栈便于排查。"""
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=500,
        content={
            "detail": L(
                _lang(request),
                "服务器内部错误，请查看服务端日志",
                "Internal server error — check the server logs",
            )
        },
    )


app.mount("/static", StaticFiles(directory=str(STATIC_ROOT)), name="static")


@app.middleware("http")
async def _static_cache(request: Request, call_next):
    """静态资源缓存头：
    - vendor 依赖文件名固定、内容不变 → 一年强缓存 + immutable（不再发校验请求）
    - spa 源码常改 → no-cache（仍发条件请求，命中 304）
    - /media 媒体 URL 已带 ?v=mtime 版本号（覆盖同名文件即换 URL）→ 一年强缓存
    """
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/static/vendor/") or path.startswith("/media/"):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    elif path.startswith("/static/spa/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


@app.middleware("http")
async def _limit_request_body(request: Request, call_next):
    """请求体上限保护：Content-Length 超限直接 413，避免解析超大 JSON 撑爆内存。"""
    cl = request.headers.get("content-length")
    if cl and cl.isdigit() and int(cl) > MAX_REQUEST_BODY:
        return JSONResponse(
            status_code=413,
            content={
                "detail": L(_lang(request), "请求体过大（上限 64MB）", "Request body too large (64MB max)")
            },
        )
    return await call_next(request)


init_db()  # 建表（幂等）


# ---------------- 静态媒体 ----------------
@app.get("/media/{filename}")
def serve_media(filename: str):
    if "/" in filename or "\\" in filename or filename.startswith((".", "%")):
        raise HTTPException(status_code=404, detail="not found")
    path = MEDIA_DIR / filename
    if not path.is_file() or not path.resolve().is_relative_to(MEDIA_DIR.resolve()):
        raise HTTPException(status_code=404, detail="not found")
    return FileResponse(path)


# ---------------- 配置管理（JSON API） ----------------
CFG_LIMITS = {"llm": 3, "drawthings": 9}  # 配置数量上限：LLM 最多 3 个，DrawThings 最多 9 个


@app.get("/api/choices")
def choices(db: Session = Depends(get_db)):
    """新建作品/创作时的可选项：全部 LLM + 全部 DrawThings 配置。"""
    cs = ConfigStore(db)
    return {
        "llm_configs": [_llm_view(c) for c in cs.list_llm()],
        "drawthing_configs": [_dt_view(c) for c in cs.list_drawthing()],
    }


@app.get("/api/configs")
def configs_list(db: Session = Depends(get_db)):
    """配置列表：一次返回 LLM + DrawThings 两组（页面无 tab，分区展示），附数量与上限。"""
    cs = ConfigStore(db)
    llms = cs.list_llm()
    dts = cs.list_drawthing()
    return {
        "llm_items": [_llm_view(c) for c in llms],
        "dt_items": [_dt_view(c) for c in dts],
        "llm_count": len(llms),
        "drawthing_count": len(dts),
        "llm_max": CFG_LIMITS["llm"],
        "dt_max": CFG_LIMITS["drawthings"],
    }


@app.get("/api/dt-models")
def dt_models(request: Request, base_url: str = "", refresh: int = 1):
    """连接 Draw Things gRPC 返回已下载的基座模型清单（供配置页下拉选择）。"""
    lang = _lang(request)
    if not base_url.strip():
        raise HTTPException(
            status_code=400,
            detail=L(lang, "请先填写 gRPC 端点（host:port）", "Enter the gRPC endpoint (host:port) first"),
        )
    try:
        from services.drawthings import fetch_models, parse_endpoint

        host, port = parse_endpoint(base_url)
        models = fetch_models(host, port, refresh=bool(refresh))
    except Exception as e:
        raise HTTPException(
            status_code=400, detail=L(lang, f"获取模型列表失败：{e}", f"Failed to fetch models: {e}")
        )
    return {"models": models}


@app.get("/api/dt-loras")
def dt_loras(
    request: Request, base_url: str = "", config_id: str = "", refresh: int = 1, db: Session = Depends(get_db)
):
    """List LoRAs advertised by Draw Things, filtered by its installed files when available."""
    lang = _lang(request)
    if not base_url.strip() and config_id:
        config = ConfigStore(db).get_drawthing(config_id)
        if not config:
            raise HTTPException(status_code=404, detail=L(lang, "配置不存在", "Config not found"))
        base_url = config.base_url
    if not base_url.strip():
        raise HTTPException(
            status_code=400, detail=L(lang, "请先填写 gRPC 端点", "Enter a gRPC endpoint first")
        )
    try:
        from services.drawthings import fetch_loras, parse_endpoint

        host, port = parse_endpoint(base_url)
        return {"loras": fetch_loras(host, port, refresh=bool(refresh))}
    except Exception as e:
        raise HTTPException(
            status_code=400, detail=L(lang, f"获取 LoRA 列表失败：{e}", f"Failed to fetch LoRAs: {e}")
        )


@app.get("/api/dt-status")
def dt_status(request: Request, base_url: str = "", config_id: str = "", db: Session = Depends(get_db)):
    """Draw Things 在线状态检测（配置页显示在线徽标）。

    - `base_url`（新建/编辑弹框里手填的端点）或 `config_id` → 检测该端点；
    - 都不带 → 一次返回全部 DrawThings 配置的状态（配置页卡片徽标，并发探测避免串行等待）。

    离线不报错，返回 {online: false, error} 由前端显示原因；只连一次 gRPC，不触发生成。"""
    lang = _lang(request)
    from concurrent.futures import ThreadPoolExecutor

    from services.drawthings import parse_endpoint, probe_endpoint

    def _probe(url: str) -> dict:
        try:
            host, port = parse_endpoint(url)
            return probe_endpoint(host, port)
        except Exception as e:
            return {
                "online": False,
                "models": 0,
                "elapsed_ms": 0,
                "error": str(e).strip() or e.__class__.__name__,
            }

    cs = ConfigStore(db)
    if base_url.strip():
        return _probe(base_url)
    if config_id:
        cfg = cs.get_drawthing(config_id)
        if not cfg:
            raise HTTPException(status_code=404, detail=L(lang, "配置不存在", "Config not found"))
        return _probe(cfg.base_url)
    cfgs = cs.list_drawthing()
    if not cfgs:
        return {"statuses": {}}
    with ThreadPoolExecutor(max_workers=min(8, len(cfgs))) as pool:
        results = list(pool.map(lambda c: _probe(c.base_url), cfgs))
    return {"statuses": {c.id: s for c, s in zip(cfgs, results, strict=True)}}


@app.post("/api/configs")
async def config_create(request: Request, db: Session = Depends(get_db)):
    lang = _lang(request)
    body = await _json_body(request)
    config_type = str(body.get("config_type") or "")
    name = str(body.get("name") or "").strip()
    base_url = str(body.get("base_url") or "").strip()
    if not name or not base_url:
        raise HTTPException(
            status_code=400, detail=L(lang, "名称和端点地址不能为空", "Name and endpoint URL are required")
        )
    thinking = str(body.get("thinking") or "default").lower()
    if thinking not in ("default", "yes", "no"):
        raise HTTPException(status_code=400, detail=L(lang, "深度思考选项无效", "Invalid thinking option"))
    thinking_param = str(body.get("thinking_param") or "auto").lower()
    if thinking_param not in ("auto", "reasoning_effort", "enable_thinking"):
        raise HTTPException(
            status_code=400, detail=L(lang, "思考参数选项无效", "Invalid thinking parameter option")
        )
    cs = ConfigStore(db)
    if config_type == "llm":
        try:
            temperature = norm_temperature(body.get("temperature"), lang)
            context_length = norm_context_length(body.get("context_length"), lang)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
    else:
        temperature, context_length = None, 0
    limit = CFG_LIMITS.get(config_type)
    if limit is not None:
        cur = len(cs.list_llm()) if config_type == "llm" else len(cs.list_drawthing())
        if cur >= limit:
            if config_type == "llm":
                msg = L(
                    lang,
                    f"LLM 配置已达上限（最多 {limit} 个），请先删除不再使用的配置",
                    f"LLM config limit reached ({limit} max) — delete an unused one first",
                )
            else:
                msg = L(
                    lang,
                    f"DrawThings 配置最多 {limit} 个，请先删除现有配置",
                    f"Only {limit} DrawThings config allowed — delete the existing one first",
                )
            raise HTTPException(status_code=400, detail=msg)
    try:
        if config_type == "llm":
            model = str(body.get("model") or "").strip()
            if not model:
                raise HTTPException(
                    status_code=400, detail=L(lang, "LLM 配置需要模型名", "LLM config requires a model name")
                )
            cs.create_llm(
                name,
                base_url,
                str(body.get("api_key") or ""),
                model,
                supports_vision="yes" if body.get("supports_vision") else "no",
                thinking=thinking,
                thinking_param=thinking_param,
                temperature=temperature,
                context_length=context_length,
            )
        elif config_type == "drawthings":
            cs.create_drawthing(name, base_url, **_dt_gen_fields(body, lang))
        else:
            raise HTTPException(status_code=400, detail=L(lang, "未知配置类型", "Unknown config type"))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=L(lang, f"保存失败：{e}", f"Save failed: {e}"))
    db.commit()
    return {"ok": True}


@app.put("/api/configs/{config_type}/{config_id}")
async def config_update(request: Request, config_type: str, config_id: str, db: Session = Depends(get_db)):
    """编辑配置。API Key 留空 = 保持原值不变（列表接口不返回 Key）。"""
    lang = _lang(request)
    body = await _json_body(request)
    name = str(body.get("name") or "").strip()
    base_url = str(body.get("base_url") or "").strip()
    if not name or not base_url:
        raise HTTPException(
            status_code=400, detail=L(lang, "名称和端点地址不能为空", "Name and endpoint URL are required")
        )
    cs = ConfigStore(db)
    try:
        if config_type == "llm":
            model = str(body.get("model") or "").strip()
            if not model:
                raise HTTPException(
                    status_code=400, detail=L(lang, "LLM 配置需要模型名", "LLM config requires a model name")
                )
            thinking = str(body.get("thinking") or "default").lower()
            if thinking not in ("default", "yes", "no"):
                raise HTTPException(
                    status_code=400, detail=L(lang, "深度思考选项无效", "Invalid thinking option")
                )
            thinking_param = str(body.get("thinking_param") or "auto").lower()
            if thinking_param not in ("auto", "reasoning_effort", "enable_thinking"):
                raise HTTPException(
                    status_code=400, detail=L(lang, "思考参数选项无效", "Invalid thinking parameter option")
                )
            raw_key = body.get("api_key")
            extra = {}
            try:
                if "temperature" in body:
                    extra["temperature"] = norm_temperature(body.get("temperature"), lang)
                if "context_length" in body:
                    extra["context_length"] = norm_context_length(body.get("context_length"), lang)
            except ValueError as e:
                raise HTTPException(status_code=400, detail=str(e))
            updated = cs.update_llm(
                config_id,
                name=name,
                base_url=base_url,
                api_key=None if raw_key in (None, "") else str(raw_key),
                model=model,
                supports_vision="yes" if body.get("supports_vision") else "no",
                thinking=thinking,
                thinking_param=thinking_param,
                **extra,
            )
        elif config_type == "drawthings":
            updated = cs.update_drawthing(
                config_id, name=name, base_url=base_url, **_dt_gen_fields(body, lang)
            )
        else:
            raise HTTPException(status_code=400, detail=L(lang, "未知配置类型", "Unknown config type"))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=L(lang, f"保存失败：{e}", f"Save failed: {e}"))
    if not updated:
        raise HTTPException(status_code=404, detail=L(lang, "配置不存在", "Config not found"))
    db.commit()
    return {"ok": True}


@app.get("/api/llm/models")
def llm_models(
    request: Request,
    base_url: str = "",
    api_key: str = "",
    config_id: str = "",
    db: Session = Depends(get_db),
):
    """从 OpenAI 兼容端点的 /models 接口拉取可用模型 id 列表（新建/编辑 LLM 配置时自动填充）。

    编辑已有配置时前端传 config_id：表单未填地址/Key 时回退用库里已存值
    （密钥不在列表接口回传，编辑弹窗里是空的，须由服务端代填）。
    """
    lang = _lang(request)
    cfg = ConfigStore(db).get_llm(config_id) if config_id else None
    base_url = (base_url or "").strip() or (cfg.base_url if cfg else "")
    if not base_url.startswith(("http://", "https://")):
        raise HTTPException(
            status_code=400, detail=L(lang, "端点地址需为 http(s) URL", "Endpoint must be an http(s) URL")
        )
    key = (api_key or "").strip() or (cfg.api_key if cfg else "")
    url = base_url.rstrip("/") + "/models"
    headers = {}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    try:
        with make_httpx_client(base_url, timeout=15.0) as client:
            r = client.get(url, headers=headers)
        if r.status_code in (401, 403):
            detail = L(
                lang,
                "端点鉴权失败：请检查 API Key" if key else "端点需要鉴权（401）：请先填写 API Key",
                "Endpoint authentication failed: check the API Key"
                if key
                else "Endpoint requires auth (401): please fill in an API Key",
            )
            raise HTTPException(status_code=400, detail=detail)
        if r.status_code != 200:
            raise HTTPException(
                status_code=400,
                detail=L(
                    lang,
                    f"端点返回 {r.status_code}，请检查地址与 API Key",
                    f"Endpoint returned {r.status_code}; check the URL and API Key",
                ),
            )
        data = r.json()
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=400, detail=L(lang, f"获取模型失败：{e}", f"Failed to fetch models: {e}")
        )
    items = data.get("data") if isinstance(data, dict) else data
    if not isinstance(items, list):
        items = []
    models: list[str] = []
    for it in items:
        mid = str(it.get("id") or it.get("name") or "").strip() if isinstance(it, dict) else str(it).strip()
        if mid and mid not in models:
            models.append(mid)
    return {"models": sorted(models)}


@app.post("/api/configs/{config_type}/{config_id}/delete")
def config_delete(request: Request, config_type: str, config_id: str, db: Session = Depends(get_db)):
    lang = _lang(request)
    cs = ConfigStore(db)
    if config_type in ("llm", "drawthings"):
        if cs.is_referenced(config_id):
            raise HTTPException(
                status_code=400,
                detail=L(
                    lang,
                    "该配置仍被项目使用，无法删除",
                    "This config is still used by a project and cannot be deleted",
                ),
            )
        ok = cs.delete_llm(config_id) if config_type == "llm" else cs.delete_drawthing(config_id)
    else:
        raise HTTPException(status_code=400, detail=L(lang, "未知配置类型", "Unknown config type"))
    if not ok:
        raise HTTPException(status_code=404, detail=L(lang, "配置不存在", "Config not found"))
    cs.clear_default_ref(config_type, config_id)  # 删掉的配置若被设为默认 → 清空引用
    db.commit()
    return {"ok": True}


@app.get("/api/settings")
def settings_get(db: Session = Depends(get_db)):
    """基础配置：新建创作的默认 LLM / DrawThings 配置。"""
    return ConfigStore(db).get_settings()


@app.put("/api/settings")
async def settings_update(request: Request, db: Session = Depends(get_db)):
    """保存基础配置（白名单字段；引用不存在的配置 id 直接 400）。"""
    lang = _lang(request)
    body = await _json_body(request)
    cs = ConfigStore(db)
    llm_id = str(body.get("default_llm_config_id") or "").strip()
    dt_id = str(body.get("default_dt_config_id") or "").strip()
    if llm_id and not cs.get_llm(llm_id):
        raise HTTPException(
            status_code=400, detail=L(lang, "默认 LLM 配置不存在", "Default LLM config not found")
        )
    if dt_id and not cs.get_drawthing(dt_id):
        raise HTTPException(
            status_code=400,
            detail=L(lang, "默认 DrawThings 配置不存在", "Default DrawThings config not found"),
        )
    return cs.update_settings(
        {
            "default_llm_config_id": llm_id,
            "default_dt_config_id": dt_id,
        }
    )


# ---------------- 应用健康检查（CS 桌面客户端探测用） ----------------
@app.get("/api/health")
def health():
    """健康检查：桌面客户端（CS）启动时轮询此端点判断本地服务是否就绪；亦可用于存活监控。

    `app` 是**身份标记**（与 services/port_util.APP_MARKER 一致）：只回 200 的本地服务
    （别的程序占着同一端口）不会被误当成本应用；`data` 是数据目录，同一台机器上
    跑着别的 checkout（`DATA_DIR` 不同）时也不会被误连；`port` 是实际监听端口。
    """
    return {
        "ok": True,
        "app": port_util.APP_MARKER,
        "port": env_int("PORT", port_util.DEFAULT_PORT),
        "data": os.path.realpath(str(data_dir)),
    }


# ---------------- 任务事件总线（WebSocket） ----------------
def _load_snapshots(all_on: bool, ids: set[str]) -> list:
    """在线程里查库：WS 订阅时的一次性快照查询是同步 SQLAlchemy，
    放进事件循环会阻塞心跳与其它连接，交给线程池执行。"""
    db = SessionLocal()
    try:
        return api_tasks.active_snapshots(db, 100) if all_on else api_tasks.snapshots_for(db, ids)
    finally:
        db.close()


@app.websocket("/ws")
async def ws_events(websocket: WebSocket):
    """任务事件总线：订阅任务后接收 progress / chapter / score / token / tool 等事件。

    协议（JSON）：
      客户端 → {"type":"sub","jobs":["id1","*"]} / {"type":"unsub","jobs":[...]} / {"type":"ping"}
      服务端 → {"type":"hello"|"ping"|"pong"} / {"type":"job","job":{...}} /
               {"type":"event","job":id,"event":name,"data":{...}}
    `"*"` 订阅全部任务状态（任务中心用）；普通任务事件只推给显式订阅的 id。
    """
    await websocket.accept()
    queue = task_manager.subscribe()
    subs: set[str] = set()
    all_jobs = {"on": False}
    send_lock = asyncio.Lock()

    async def send(payload: dict) -> None:
        async with send_lock:
            await websocket.send_json(payload)

    async def receiver() -> None:
        try:
            while True:
                msg = await websocket.receive_json()
                typ = str(msg.get("type") or "")
                ids = [str(x) for x in (msg.get("jobs") or [])]
                if typ == "sub":
                    if "*" in ids:
                        all_jobs["on"] = True
                    subs.update(x for x in ids if x != "*")
                    snaps = await run_in_threadpool(_load_snapshots, all_jobs["on"], set(subs))
                    for s in snaps:
                        await send({"type": "job", "job": s})
                elif typ == "unsub":
                    if "*" in ids:
                        all_jobs["on"] = False
                    subs.difference_update(x for x in ids if x != "*")
                elif typ == "ping":
                    await send({"type": "pong"})
        except Exception:
            pass  # 连接关闭：主循环会感知并清理

    recv_task = asyncio.create_task(receiver())
    try:
        await send({"type": "hello"})
        while True:
            try:
                msg = await asyncio.wait_for(queue.get(), timeout=15)
            except TimeoutError:
                await send({"type": "ping"})  # 心跳：保持连接不被中间层断开
                continue
            if msg.get("type") == "event":
                if msg.get("job") in subs:
                    await send(msg)
            elif msg.get("type") == "job":
                job = msg.get("job") or {}
                if all_jobs["on"] or job.get("id") in subs:
                    await send(msg)
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        recv_task.cancel()
        task_manager.unsubscribe(queue)


# ---------------- SPA 外壳 ----------------
SPA_SHELL = STATIC_ROOT / "spa" / "index.html"

# 外壳 HTML 每次刷新 / 深链都要返回：按 mtime 缓存内容 + ETag，省掉重复磁盘 IO，
# 同时保留「改完 index.html 立即生效」（文件一改 mtime 变，缓存即失效）。
_SHELL_CACHE: dict = {"mtime_ns": -1, "body": b"", "etag": ""}


def _shell_payload() -> tuple[bytes, str]:
    st = SPA_SHELL.stat()
    if st.st_mtime_ns != _SHELL_CACHE["mtime_ns"]:
        body = SPA_SHELL.read_bytes()
        _SHELL_CACHE.update(
            body=body,
            mtime_ns=st.st_mtime_ns,
            etag=hashlib.sha256(body).hexdigest()[:16],
        )
    return _SHELL_CACHE["body"], '"' + _SHELL_CACHE["etag"] + '"'


@app.get("/{full_path:path}")
def spa_shell(full_path: str, request: Request):
    """非 /api、/static、/media 的路径一律返回 SPA 外壳（前端路由接管，刷新深链可用）。
    未匹配到的 /api/* 直接 404（避免把 JSON 接口吞成 SPA 页面）。"""
    if full_path.startswith(("api/", "static/", "media/")):
        raise HTTPException(status_code=404, detail="Not Found")
    body, etag = _shell_payload()
    headers = {"Cache-Control": "no-cache", "ETag": etag, "X-Content-Type-Options": "nosniff"}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=body, media_type="text/html", headers=headers)


if __name__ == "__main__":
    import os as _os

    # CS 桌面客户端以 RELOAD=0 拉起本进程（生产模式）；开发时可用 RELOAD=1 python main.py。
    # 默认只绑 127.0.0.1（本地单用户，不对外；如需局域网访问可显式设 HOST=0.0.0.0）。
    # 端口自适应（先复用已运行实例，再顺延）见 services/port_util.py；实际端口写入 data/.server.port。
    _reload = _os.getenv("RELOAD", "0") == "1"
    port_util.serve(
        "main:app" if _reload else app,
        host=_os.getenv("HOST", "127.0.0.1"),
        preferred=env_int("PORT", port_util.DEFAULT_PORT),
        reload=_reload,
    )
