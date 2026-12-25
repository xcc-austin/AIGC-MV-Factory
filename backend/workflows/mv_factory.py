from __future__ import annotations

import json
import logging
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph

from agents.runtime import get_langgraph_checkpointer
from agents.specialists.scene_coder import (
    build_job_composition_tsx,
    build_job_entry_tsx,
    generate_scene_code,
)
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


class JobCancelledError(RuntimeError):
    """Raised cleanly when the user cancels a running MV pipeline."""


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
    review_provider_name: str
    review_model_name: str
    image_model_name: str
    selected_skills: list[str]
    fix_feedback: str
    qa_attempt: int
    blueprint: dict[str, Any]
    storyboard: dict[str, Any]
    assets: list[dict[str, Any]]
    code_files: list[dict[str, Any]]
    skills_used: list[dict[str, Any]]
    entry_rel_path: str
    bundle_path: str
    render_dispatched: bool


def _check_not_cancelled(job_id: str) -> None:
    if redis_bus.is_job_cancelled(job_id):
        raise JobCancelledError("任务已被用户取消")
    with SessionLocal() as db:
        job = db.get(MVJobRecord, job_id)
        if job is not None and job.cancelled:
            raise JobCancelledError("任务已被用户取消")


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
            job.stage_logs = logs[-120:]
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


def _merge_skills_audit(existing: list[dict[str, Any]], incoming: list[dict[str, str]]) -> list[dict[str, Any]]:
    seen = {(item.get("agent"), item.get("skill")) for item in existing}
    merged = list(existing)
    for row in incoming:
        key = (row.get("agent"), row.get("skill"))
        if key not in seen:
            seen.add(key)
            merged.append(row)
    return merged


def _node_analyze_audio(state: MVFactoryState) -> MVFactoryState:
    job_id = state["job_id"]
    _check_not_cancelled(job_id)
    _append_log_and_broadcast(job_id, status="analyzing_audio", progress=12, message="正在进行音频 DSP 节拍、频谱与段落解析...")
    blueprint = analyze_audio_file(Path(state["audio_path"]), state.get("lyrics_text", ""))
    if blueprint.duration_sec > settings.MV_MAX_AUDIO_DURATION_SEC:
        raise ValueError(f"音频时长超过限制（{blueprint.duration_sec:.1f}s > {settings.MV_MAX_AUDIO_DURATION_SEC:.0f}s）")

    job_dir = ROOT_DIR / "workspace" / "jobs" / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    (job_dir / "blueprint.json").write_text(blueprint.model_dump_json(indent=2), encoding="utf-8")

    # Copy audio into renderer/public/jobs/<job_id>/ so Remotion staticFile() can load it cleanly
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
    _check_not_cancelled(job_id)
    _append_log_and_broadcast(
        job_id,
        status="directing",
        progress=35,
        message=f"Style Director Agent ({state.get('provider_name')}/{state.get('model_name') or 'default'}) 正在策划音画分镜...",
    )
    blueprint = AudioBlueprint.model_validate(state["blueprint"])
    storyboard, used = run_style_director(
        title=state["title"],
        artist=state.get("artist", ""),
        style=state["style"],
        blueprint=blueprint,
        provider_name=state.get("provider_name", "openai"),
        model_name=state.get("model_name", ""),
        selected_skills=list(state.get("selected_skills") or []),
    )
    skills_used = _merge_skills_audit(list(state.get("skills_used") or []), used)
    job_dir = ROOT_DIR / "workspace" / "jobs" / job_id
    (job_dir / "storyboard.json").write_text(storyboard.model_dump_json(indent=2), encoding="utf-8")
    _append_log_and_broadcast(
        job_id,
        status="directing",
        progress=48,
        message=f"导演分镜完成：共规划 {len(storyboard.scenes)} 个动态场景（已加载 {len(used)} 项 Skills）",
        extra={"storyboard": storyboard.model_dump(), "skills_used": skills_used},
    )
    return {"storyboard": storyboard.model_dump(), "skills_used": skills_used}


def _node_generate_hybrid_assets(state: MVFactoryState) -> MVFactoryState:
    job_id = state["job_id"]
    _check_not_cancelled(job_id)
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

    img_model = state.get("image_model_name", "") or settings.GPT_IMAGE_MODEL
    _append_log_and_broadcast(
        job_id,
        status="generating_images",
        progress=52,
        message=f"正在调用复用生图引擎 ({img_model}) 生成混合模式场景底图...",
    )
    public_job_dir = ROOT_DIR / "renderer" / "public" / "jobs" / job_id
    public_job_dir.mkdir(parents=True, exist_ok=True)

    with SessionLocal() as db:
        for scene in storyboard.scenes:
            _check_not_cancelled(job_id)
            if not scene.image_prompt.strip():
                continue
            try:
                generated = generate_mv_asset_image(
                    db,
                    state["owner"],
                    prompt=scene.image_prompt,
                    aspect_ratio=style.get("aspect_ratio", "16:9"),
                    session_title=f"MV · {state['title']}",
                    image_model=img_model,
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
                            "model": img_model,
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


def _generate_and_write_job_code(
    *,
    job_id: str,
    title: str,
    artist: str,
    audio_path: str,
    style: dict[str, Any],
    blueprint: AudioBlueprint,
    storyboard: MVStoryboard,
    assets: list[dict[str, Any]],
    provider_name: str,
    model_name: str,
    fix_feedback: str = "",
    existing_skills: list[dict[str, Any]] | None = None,
    selected_skills: list[str] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str, str]:
    asset_by_scene = {item["scene_id"]: item["public_path"] for item in assets}
    fps = int(style.get("fps") or settings.MV_DEFAULT_FPS)
    short_id = job_id.replace("-", "")[:12]
    gen_dir = ROOT_DIR / "renderer" / "src" / "generated" / f"job_{short_id}"
    gen_dir.mkdir(parents=True, exist_ok=True)

    generated_scenes: list[GeneratedSceneCode] = []
    code_files_meta: list[dict[str, Any]] = []
    skills_used = list(existing_skills or [])

    for scene in storyboard.scenes:
        _check_not_cancelled(job_id)
        scene_code, used = generate_scene_code(
            scene=scene,
            style=style,
            blueprint=blueprint,
            asset_rel_path=asset_by_scene.get(scene.scene_id),
            fix_feedback=fix_feedback,
            provider_name=provider_name,
            model_name=model_name,
            selected_skills=selected_skills,
        )
        skills_used = _merge_skills_audit(skills_used, used)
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

    # Isolated per-job entry point (eliminates cross-job race condition!)
    entry_file = gen_dir / "entry.tsx"
    entry_file.write_text(build_job_entry_tsx(), encoding="utf-8")
    entry_rel_to_renderer = str(entry_file.relative_to(ROOT_DIR / "renderer"))

    src_audio_suffix = Path(audio_path).suffix.lower()
    bundle = {
        "job_id": job_id,
        "short_id": short_id,
        "entry_path": entry_rel_to_renderer,
        "title": title,
        "artist": artist,
        "fps": fps,
        "aspect_ratio": style.get("aspect_ratio", "16:9"),
        "duration_in_frames": max(fps * 2, int(round(blueprint.duration_sec * fps))),
        "audio_public_path": f"jobs/{job_id}/track{src_audio_suffix}",
        "blueprint": blueprint.model_dump(),
        "style": style,
        "storyboard": storyboard.model_dump(),
    }
    bundle_path = ROOT_DIR / "workspace" / "jobs" / job_id / "render_bundle.json"
    bundle_path.parent.mkdir(parents=True, exist_ok=True)
    bundle_path.write_text(json.dumps(bundle, ensure_ascii=False, indent=2), encoding="utf-8")
    return code_files_meta, skills_used, entry_rel_to_renderer, str(bundle_path)


def _node_code_scenes(state: MVFactoryState) -> MVFactoryState:
    job_id = state["job_id"]
    _check_not_cancelled(job_id)
    _append_log_and_broadcast(job_id, status="coding_scenes", progress=66, message="Scene Coder Agent 正在编写隔离的 Remotion TSX 场景模块...")

    blueprint = AudioBlueprint.model_validate(state["blueprint"])
    storyboard = MVStoryboard.model_validate(state["storyboard"])
    code_files_meta, skills_used, entry_rel, bundle_path = _generate_and_write_job_code(
        job_id=job_id,
        title=state["title"],
        artist=state.get("artist", ""),
        audio_path=state["audio_path"],
        style=state["style"],
        blueprint=blueprint,
        storyboard=storyboard,
        assets=list(state.get("assets") or []),
        provider_name=state.get("provider_name", "openai"),
        model_name=state.get("model_name", ""),
        fix_feedback=state.get("fix_feedback", ""),
        existing_skills=list(state.get("skills_used") or []),
        selected_skills=list(state.get("selected_skills") or []),
    )
    _append_log_and_broadcast(
        job_id,
        status="coding_scenes",
        progress=78,
        message=f"代码生成完成：已输出 {len(code_files_meta)} 个独立 TSX 模块（入口：{entry_rel}）",
        extra={"generated_code_files": code_files_meta, "skills_used": skills_used},
    )
    return {
        "code_files": code_files_meta,
        "skills_used": skills_used,
        "entry_rel_path": entry_rel,
        "bundle_path": bundle_path,
    }


def _node_dispatch_render(state: MVFactoryState) -> MVFactoryState:
    job_id = state["job_id"]
    _check_not_cancelled(job_id)
    payload = {
        "job_id": job_id,
        "phase": "still_qa_then_render",
        "bundle_path": state["bundle_path"],
        "entry_path": state.get("entry_rel_path", ""),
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
            message="已投递至 RabbitMQ [mv.render.execute]，等待 Node Remotion Worker 执行 tsc 编译门禁、抽帧审片与渲染...",
        )
    else:
        _append_log_and_broadcast(
            job_id,
            status="completed",
            progress=100,
            message="代码与分镜已就绪（当前为离线/测试模式，未连接 Render Worker；启动 render-worker 后可点击“推送渲染”直接导出 MP4）",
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
    return graph.compile(checkpointer=get_langgraph_checkpointer())


mv_factory_graph = build_mv_factory_graph()


def regenerate_scenes_for_qa_fix(job_id: str, fix_feedback: str) -> bool:
    """Closed-loop QA self-healing: regenerate TSX scenes with compiler/critic feedback and re-enqueue render."""
    from infrastructure.providers.registry import current_provider_owner

    with SessionLocal() as db:
        job = db.get(MVJobRecord, job_id)
        if job is None or job.cancelled:
            return False
        current_provider_owner.set(job.owner)
        audio_record = get_upload(db, job.audio_upload_id, job.owner)
        audio_path = str(upload_abs_path(audio_record))
        blueprint = AudioBlueprint.model_validate(job.audio_blueprint)
        storyboard = MVStoryboard.model_validate(job.storyboard)
        style = dict(job.style_snapshot or {})
        assets = list(job.generated_assets or [])
        existing_skills = list(job.skills_used or [])
        provider_name = job.provider_name
        model_name = job.model_name
        attempt = job.qa_attempts

    _append_log_and_broadcast(
        job_id,
        status="coding_scenes",
        progress=70,
        message=f"自愈闭环启动（第 {attempt} 次自动修复）：Scene Coder 正在根据质检反馈重写 TSX...",
    )
    code_files, skills_used, entry_rel, bundle_path = _generate_and_write_job_code(
        job_id=job_id,
        title=job.title,
        artist=job.artist,
        audio_path=audio_path,
        style=style,
        blueprint=blueprint,
        storyboard=storyboard,
        assets=assets,
        provider_name=provider_name,
        model_name=model_name,
        fix_feedback=fix_feedback,
        existing_skills=existing_skills,
    )
    _append_log_and_broadcast(
        job_id,
        status="qa_verifying",
        progress=84,
        message=f"第 {attempt} 次修复代码已重写完毕，重新投递至 RabbitMQ 渲染质检队列...",
        extra={"generated_code_files": code_files, "skills_used": skills_used},
    )
    if settings.QUEUE_DISPATCH_MODE == "rabbitmq":
        return rabbitmq_client.publish(
            QUEUE_RENDER_EXECUTE,
            {
                "job_id": job_id,
                "phase": "still_qa_then_render",
                "bundle_path": bundle_path,
                "entry_path": entry_rel,
                "short_id": job_id.replace("-", "")[:12],
            },
        )
    return True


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
            from infrastructure.providers.registry import current_provider_owner

            current_provider_owner.set(job.owner)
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
                "review_provider_name": job.review_provider_name,
                "review_model_name": job.review_model_name,
                "image_model_name": job.image_model_name,
                "selected_skills": list(job.selected_skills or []),
                "fix_feedback": "",
                "qa_attempt": job.qa_attempts,
                "skills_used": list(job.skills_used or []),
            }

        try:
            mv_factory_graph.invoke(
                initial_state,
                config={"configurable": {"thread_id": f"mv_job_{job_id}"}},
            )
        except JobCancelledError as exc:
            _append_log_and_broadcast(job_id, status="cancelled", progress=0, message=str(exc))
        except Exception as exc:
            logger.exception("mv_pipeline_failed job_id=%s", job_id)
            _append_log_and_broadcast(
                job_id,
                status="failed",
                progress=0,
                message=f"流水线执行失败：{exc}",
                extra={"error_message": str(exc)},
            )
