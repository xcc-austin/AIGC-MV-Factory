from __future__ import annotations

import json
import logging
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from sqlalchemy.orm import Session

from agents.specialists.scene_coder import build_job_composition_tsx, generate_scene_code
from agents.specialists.style_director import run_style_director
from config.settings import ROOT_DIR, settings
from domain.schemas import AudioBlueprint, GeneratedSceneCode, MVStoryboard
from infrastructure.cache.redis_client import redis_bus
from infrastructure.mq.rabbitmq import QUEUE_RENDER_EXECUTE, rabbitmq_client
from models.orm import MVJobRecord, SessionLocal
from services.audio_analysis import analyze_audio_file
from services.image_generation import generate_mv_asset_image
from services.uploads import get_upload, upload_abs_path


logger = logging.getLogger("mvfactory.workflow")


class MVFactoryState(TypedDict, total=False):
    job_id: str
    owner: str
    title: str
    artist: str
    audio_path: str
    lyrics_text: str
    style: dict[str, Any]
    provider_name: str
    model_name: str
    fix_feedback: str
    qa_attempt: int
    blueprint: dict[str, Any]
    storyboard: dict[str, Any]
    assets: list[dict[str, Any]]
    code_files: list[dict[str, Any]]
    bundle_path: str
    render_dispatched: bool


def _append_log_and_broadcast(
    job_id: str,
    *,
    status: str,
    progress: int,
    message: str,
    extra: dict[str, Any] | None = None,
) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with SessionLocal() as db:
        job = db.get(MVJobRecord, job_id)
        if job is not None:
            job.status = status
            job.stage_progress = progress
            job.current_message = message
            logs = list(job.stage_logs or [])
            logs.append({"ts": now, "stage": status, "progress": progress, "message": message})
            job.stage_logs = logs[-80:]
            if extra:
                for key, value in extra.items():
                    if hasattr(job, key):
                        setattr(job, key, value)
            db.commit()

    payload = {
        "status": status,
        "stage_progress": progress,
        "current_message": message,
        "updated_at": now,
    }
    redis_bus.set_job_progress(job_id, payload)
    redis_bus.publish_event(job_id, {"type": "job_progress", **payload})


def _node_analyze_audio(state: MVFactoryState) -> MVFactoryState:
    job_id = state["job_id"]
    _append_log_and_broadcast(job_id, status="analyzing_audio", progress=12, message="正在进行音频 DSP 节拍、频谱与段落解析...")
    blueprint = analyze_audio_file(Path(state["audio_path"]), state.get("lyrics_text", ""))
    job_dir = ROOT_DIR / "workspace" / "jobs" / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    (job_dir / "blueprint.json").write_text(blueprint.model_dump_json(indent=2), encoding="utf-8")

    # Copy audio into renderer/public/jobs/<job_id>/ so Remotion staticFile() can access it directly
    src_audio = Path(state["audio_path"])
    public_job_dir = ROOT_DIR / "renderer" / "public" / "jobs" / job_id
    public_job_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_audio, public_job_dir / f"track{src_audio.suffix.lower()}")

    _append_log_and_broadcast(
        job_id,
        status="analyzing_audio",
        progress=24,
        message=f"音频解析完成：{blueprint.duration_sec}s · {blueprint.bpm} BPM · {len(blueprint.sections)} 个段落 · {len(blueprint.lyrics)} 句歌词",
        extra={"audio_blueprint": blueprint.model_dump()},
    )
    return {"blueprint": blueprint.model_dump()}


def _node_direct_storyboard(state: MVFactoryState) -> MVFactoryState:
    job_id = state["job_id"]
    _append_log_and_broadcast(job_id, status="directing", progress=35, message="Style Director Agent 正在根据你的自定义风格策划音画分镜...")
    blueprint = AudioBlueprint.model_validate(state["blueprint"])
    storyboard = run_style_director(
        title=state["title"],
        artist=state.get("artist", ""),
        style=state["style"],
        blueprint=blueprint,
        provider_name=state.get("provider_name", "openai"),
        model_name=state.get("model_name", ""),
    )
    job_dir = ROOT_DIR / "workspace" / "jobs" / job_id
    (job_dir / "storyboard.json").write_text(storyboard.model_dump_json(indent=2), encoding="utf-8")
    _append_log_and_broadcast(
        job_id,
        status="directing",
        progress=48,
        message=f"导演分镜完成：共规划 {len(storyboard.scenes)} 个动态场景",
        extra={"storyboard": storyboard.model_dump()},
    )
    return {"storyboard": storyboard.model_dump()}


def _node_generate_hybrid_assets(state: MVFactoryState) -> MVFactoryState:
    job_id = state["job_id"]
    style = state["style"]
    storyboard = MVStoryboard.model_validate(state["storyboard"])
    assets: list[dict[str, Any]] = []

    if style.get("render_mode") != "hybrid_image":
        _append_log_and_broadcast(
            job_id,
            status="generating_images",
            progress=55,
            message="当前为纯代码模式（Pure Code），跳过 AI 生图环节",
            extra={"generated_assets": []},
        )
        return {"assets": []}

    _append_log_and_broadcast(job_id, status="generating_images", progress=52, message="正在调用复用生图接口生成混合模式背景素材...")
    public_job_dir = ROOT_DIR / "renderer" / "public" / "jobs" / job_id
    public_job_dir.mkdir(parents=True, exist_ok=True)

    with SessionLocal() as db:
        for scene in storyboard.scenes:
            if scene.background_mode != "hybrid_ai_image" or not scene.image_prompt:
                continue
            try:
                generated = generate_mv_asset_image(
                    db,
                    state["owner"],
                    prompt=scene.image_prompt,
                    aspect_ratio=style.get("aspect_ratio", "16:9"),
                    session_title=f"MV · {state['title']}",
                )
            except Exception as exc:
                logger.warning("hybrid_image_gen_skipped scene=%s err=%s", scene.scene_id, exc)
                generated = None

            if generated is not None:
                from models.orm import GeneratedImageRecord

                rec = db.get(GeneratedImageRecord, str(generated.id))
                if rec is not None:
                    src_img = ROOT_DIR / rec.stored_path
                    ext = src_img.suffix or ".png"
                    rel_public = f"jobs/{job_id}/{scene.scene_id}{ext}"
                    shutil.copy2(src_img, public_job_dir / f"{scene.scene_id}{ext}")
                    assets.append(
                        {
                            "scene_id": scene.scene_id,
                            "image_id": str(generated.id),
                            "content_url": generated.content_url,
                            "public_path": rel_public,
                            "prompt": scene.image_prompt,
                        }
                    )

    msg = f"混合素材阶段完成：生成 {len(assets)} 张 AI 场景底图" if assets else "未配置生图密钥或无需底图，自动切换为高阶纯代码渲染"
    _append_log_and_broadcast(
        job_id,
        status="generating_images",
        progress=60,
        message=msg,
        extra={"generated_assets": assets},
    )
    return {"assets": assets}


def _node_code_scenes(state: MVFactoryState) -> MVFactoryState:
    job_id = state["job_id"]
    style = state["style"]
    blueprint = AudioBlueprint.model_validate(state["blueprint"])
    storyboard = MVStoryboard.model_validate(state["storyboard"])
    asset_by_scene = {item["scene_id"]: item["public_path"] for item in state.get("assets", [])}
    fps = int(style.get("fps") or settings.MV_DEFAULT_FPS)

    _append_log_and_broadcast(job_id, status="coding_scenes", progress=66, message="Scene Coder Agent 正在并行编写 Remotion TSX 场景代码...")

    short_id = job_id.replace("-", "")[:12]
    gen_dir = ROOT_DIR / "renderer" / "src" / "generated" / f"job_{short_id}"
    gen_dir.mkdir(parents=True, exist_ok=True)

    generated_scenes: list[GeneratedSceneCode] = []
    code_files_meta: list[dict[str, Any]] = []

    for scene in storyboard.scenes:
        scene_code = generate_scene_code(
            scene=scene,
            style=style,
            blueprint=blueprint,
            asset_rel_path=asset_by_scene.get(scene.scene_id),
            fix_feedback=state.get("fix_feedback", ""),
            provider_name=state.get("provider_name", "openai"),
            model_name=state.get("model_name", ""),
        )
        generated_scenes.append(scene_code)
        target_file = gen_dir / f"{scene_code.component_name}.tsx"
        target_file.write_text(scene_code.tsx_code, encoding="utf-8")
        code_files_meta.append(
            {
                "scene_id": scene.scene_id,
                "filename": f"{scene_code.component_name}.tsx",
                "rel_path": str(target_file.relative_to(ROOT_DIR)),
                "code": scene_code.tsx_code,
            }
        )

    composition_tsx = build_job_composition_tsx(job_id, storyboard, generated_scenes, fps)
    comp_file = gen_dir / "JobComposition.tsx"
    comp_file.write_text(composition_tsx, encoding="utf-8")
    code_files_meta.append(
        {
            "scene_id": "root",
            "filename": "JobComposition.tsx",
            "rel_path": str(comp_file.relative_to(ROOT_DIR)),
            "code": composition_tsx,
        }
    )

    # Also update active entry pointer so Remotion Root always bundles the generated job cleanly
    entry_index = ROOT_DIR / "renderer" / "src" / "generated" / "activeJob.tsx"
    entry_index.write_text(
        f'export {{ GeneratedJobComposition as ActiveJobComposition }} from "./job_{short_id}/JobComposition";\n',
        encoding="utf-8",
    )

    src_audio_suffix = Path(state["audio_path"]).suffix.lower()
    bundle = {
        "job_id": job_id,
        "short_id": short_id,
        "title": state["title"],
        "artist": state.get("artist", ""),
        "fps": fps,
        "aspect_ratio": style.get("aspect_ratio", "16:9"),
        "duration_in_frames": max(fps * 2, int(round(blueprint.duration_sec * fps))),
        "audio_public_path": f"jobs/{job_id}/track{src_audio_suffix}",
        "blueprint": state["blueprint"],
        "style": style,
        "storyboard": state["storyboard"],
    }
    bundle_path = ROOT_DIR / "workspace" / "jobs" / job_id / "render_bundle.json"
    bundle_path.write_text(json.dumps(bundle, ensure_ascii=False, indent=2), encoding="utf-8")

    _append_log_and_broadcast(
        job_id,
        status="coding_scenes",
        progress=78,
        message=f"代码生成完成：已输出 {len(code_files_meta)} 个 Remotion TSX 模块，准备投递渲染队列",
        extra={"generated_code_files": code_files_meta},
    )
    return {"code_files": code_files_meta, "bundle_path": str(bundle_path)}


def _node_dispatch_render(state: MVFactoryState) -> MVFactoryState:
    job_id = state["job_id"]
    payload = {
        "job_id": job_id,
        "phase": "still_qa_then_render",
        "bundle_path": state["bundle_path"],
        "short_id": job_id.replace("-", "")[:12],
    }
    dispatched = False
    if settings.QUEUE_DISPATCH_MODE == "rabbitmq":
        dispatched = rabbitmq_client.publish(QUEUE_RENDER_EXECUTE, payload)

    if dispatched:
        _append_log_and_broadcast(
            job_id,
            status="qa_verifying",
            progress=84,
            message="已投递至 RabbitMQ [mv.render.execute]，等待 Node Remotion Worker 执行 tsc 编译检查、抽帧审片与渲染...",
        )
    else:
        _append_log_and_broadcast(
            job_id,
            status="completed",
            progress=100,
            message="代码与分镜已就绪（当前为离线/测试模式，未连接 Render Worker；启动 render-worker 后可点击“重新渲染”直接出片 MP4）",
        )
    return {"render_dispatched": dispatched}


def build_mv_factory_graph():
    graph = StateGraph(MVFactoryState)
    graph.add_node("analyze_audio", _node_analyze_audio)
    graph.add_node("direct_storyboard", _node_direct_storyboard)
    graph.add_node("generate_hybrid_assets", _node_generate_hybrid_assets)
    graph.add_node("code_scenes", _node_code_scenes)
    graph.add_node("dispatch_render", _node_dispatch_render)

    graph.add_edge(START, "analyze_audio")
    graph.add_edge("analyze_audio", "direct_storyboard")
    graph.add_edge("direct_storyboard", "generate_hybrid_assets")
    graph.add_edge("generate_hybrid_assets", "code_scenes")
    graph.add_edge("code_scenes", "dispatch_render")
    graph.add_edge("dispatch_render", END)
    return graph.compile()


mv_factory_graph = build_mv_factory_graph()


def run_mv_pipeline_for_job(job_id: str) -> None:
    """Execute the full Python-side LangGraph MV pipeline under a Redis distributed lock."""
    with redis_bus.job_lock(job_id) as acquired:
        if not acquired:
            logger.info("job_already_locked_skipping job_id=%s", job_id)
            return

        with SessionLocal() as db:
            job = db.get(MVJobRecord, job_id)
            if job is None:
                logger.warning("job_not_found job_id=%s", job_id)
                return
            audio_record = get_upload(db, job.audio_upload_id, job.owner)
            audio_path = upload_abs_path(audio_record)
            initial_state: MVFactoryState = {
                "job_id": job.id,
                "owner": job.owner,
                "title": job.title,
                "artist": job.artist,
                "audio_path": str(audio_path),
                "lyrics_text": job.lyrics_text,
                "style": dict(job.style_snapshot or {}),
                "provider_name": job.provider_name,
                "model_name": job.model_name,
                "fix_feedback": "",
                "qa_attempt": 0,
            }

        try:
            mv_factory_graph.invoke(initial_state)
        except Exception as exc:
            logger.exception("mv_pipeline_failed job_id=%s", job_id)
            _append_log_and_broadcast(
                job_id,
                status="failed",
                progress=0,
                message=f"流水线执行失败：{exc}",
                extra={"error_message": str(exc)},
            )
