from __future__ import annotations

import io
import math
import os
import struct
import time
import wave

os.environ["APP_ENV"] = "test"
os.environ["QUEUE_DISPATCH_MODE"] = "inline"
os.environ["AGENT_RUNTIME"] = "local"
os.environ["DATABASE_URL"] = "sqlite:///./workspace/test_mv_factory.db"

from fastapi.testclient import TestClient

from config.settings import ROOT_DIR, settings
from main import app
from models.orm import init_db


def _synth_test_wav(duration_sec: float = 4.0, sr: int = 22050, bpm: float = 120.0) -> bytes:
    """Synthesize a crisp 4-second beat + melodic WAV for deterministic DSP testing."""
    buf = io.BytesIO()
    n_frames = int(duration_sec * sr)
    beat_interval = 60.0 / bpm
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        frames = bytearray()
        for i in range(n_frames):
            t = i / sr
            beat_phase = t % beat_interval
            kick_env = math.exp(-beat_phase * 18.0)
            kick = math.sin(2.0 * math.pi * (65.0 + 40.0 * kick_env) * t) * kick_env * 0.65
            pad = math.sin(2.0 * math.pi * 440.0 * t) * 0.15
            sample = max(-0.98, min(0.98, kick + pad))
            frames.extend(struct.pack("<h", int(sample * 32767)))
        wf.writeframes(bytes(frames))
    return buf.getvalue()


def test_full_mv_factory_architecture_and_validations():
    test_db = ROOT_DIR / "workspace" / "test_mv_factory.db"
    if test_db.exists():
        test_db.unlink()
    init_db()

    with TestClient(app) as client:
        # 1. Login + RequestId middleware header check
        login_res = client.post("/api/auth/login", json={"username": "director", "password": "director"})
        assert login_res.status_code == 200
        assert login_res.json()["authenticated"] is True
        assert login_res.headers.get("X-Request-Id")

        # 2. Model catalog includes all discovered models across OpenAI, DeepSeek, GPT Image
        models_res = client.get("/api/models")
        assert models_res.status_code == 200
        catalog = models_res.json()
        llm_ids = {m["id"] for p in catalog["llm_providers"] for m in p["models"]}
        img_ids = {m["id"] for m in catalog["image_models"]}
        assert "gpt-6.3-astra" in llm_ids
        assert "deepseek-v4-pro" in llm_ids
        assert "gpt-image-2.6" in img_ids
        assert len(llm_ids) >= 11
        assert len(img_ids) >= 7

        # 3. Strict HEX validation on Style Profile rejects invalid hex
        bad_style = client.post(
            "/api/styles",
            json={
                "name": "Bad Hex",
                "visual_prompt": "Test invalid hex",
                "palette": {"background": "not-a-hex"},
            },
        )
        assert bad_style.status_code == 422

        # 4. Create valid custom Style Profile
        style_res = client.post(
            "/api/styles",
            json={
                "name": "暗夜液态铬银",
                "description": "用户完全自定义的高对比液态金属与极简瑞士排版",
                "visual_prompt": "Liquid chrome waves, obsidian void, razor-sharp typography, ultraviolet rim light",
                "render_mode": "pure_code",
                "aspect_ratio": "16:9",
                "fps": 30,
                "palette": {
                    "background": "#07070A",
                    "primary": "#A855F7",
                    "secondary": "#22D3EE",
                    "accent": "#F43F5E",
                    "text": "#FAFAFA",
                },
                "typography": {"lyric_style": "冰裂衬线逐字消散并随低频微震", "title_weight": 800},
                "motion_config": {"beat_reactivity": 0.88, "camera_motion": 0.72, "visual_density": 0.8, "transition_style": "极光扫屏自然溶入下一幕"},
                "code_directives": "Emphasize bass kick radial rings and bold typographic cuts",
            },
        )
        assert style_res.status_code == 201
        style = style_res.json()

        # 5. Create custom Agent Skill BEFORE running job so it auto-injects into Director & Coder
        create_skill_res = client.post(
            "/api/skills",
            json={
                "name": "vaporwave-glitch-mv",
                "version": "1.0.0",
                "category": "custom",
                "description": "蒸汽波故障转场与 VHS 扫线规范",
                "body": "# Vaporwave Glitch\n- Chorus uses glitch transition.",
                "enabled": True,
            },
        )
        assert create_skill_res.status_code == 201

        # 6. Magic-byte validation rejects spoofed WAV upload
        fake_wav = client.post(
            "/api/uploads",
            files={"file": ("fake.wav", b"NOT_A_REAL_WAV_FILE_DATA", "audio/wav")},
        )
        assert fake_wav.status_code == 422

        # 7. Upload real synthetic WAV + test instant audio-meta pre-flight endpoint
        wav_bytes = _synth_test_wav(duration_sec=4.0)
        up_res = client.post(
            "/api/uploads",
            files={"file": ("midnight_pulse.wav", wav_bytes, "audio/wav")},
        )
        assert up_res.status_code == 201
        upload = up_res.json()

        meta_res = client.get(f"/api/uploads/{upload['id']}/audio-meta")
        assert meta_res.status_code == 200
        meta = meta_res.json()
        assert meta["duration_sec"] >= 3.9
        assert len(meta["waveform_peaks"]) == 160

        # 8. Launch MV Factory Job with explicit switched models
        job_res = client.post(
            "/api/jobs",
            json={
                "title": "Midnight Pulse",
                "artist": "Zane",
                "audio_upload_id": upload["id"],
                "lyrics_text": "[00:00.50]Neon shadows on the floor\n[00:02.10]Code is dancing to the core",
                "style_profile_id": style["id"],
                "provider_name": "deepseek",
                "model_name": "deepseek-v4-pro",
                "review_provider_name": "openai",
                "review_model_name": "gpt-6.3-astra",
                "image_model_name": "gpt-image-2.6-flare",
                "selected_skills": ["vaporwave-glitch-mv"],
            },
        )
        assert job_res.status_code == 201
        job_id = job_res.json()["id"]

        # 9. Verify DSP blueprint, Director storyboard, isolated Remotion entry.tsx, and /skill Audit!
        detail_res = client.get(f"/api/jobs/{job_id}")
        assert detail_res.status_code == 200
        job = detail_res.json()
        assert job["status"] == "completed"
        assert job["model_name"] == "deepseek-v4-pro"
        assert job["review_model_name"] == "gpt-6.3-astra"
        assert job["image_model_name"] == "gpt-image-2.6-flare"
        assert job["selected_skills"] == ["vaporwave-glitch-mv"]
        used_skill_names = {item["skill"] for item in job["skills_used"]}
        assert "vaporwave-glitch-mv" in used_skill_names
        assert any(item["skill"] == "vaporwave-glitch-mv" and item["reason"] == "user_slash_command" for item in job["skills_used"])
        assert "audio-reactive-remotion" in used_skill_names

        short_id = job_id.replace("-", "")[:12]
        assert (ROOT_DIR / "renderer" / "src" / "generated" / f"job_{short_id}" / "entry.tsx").is_file()

        # 10. Worker Callback Security: wrong token -> 401
        bad_cb = client.post(
            "/api/jobs/internal/render-callback",
            headers={"X-Worker-Token": "wrong-token"},
            json={"job_id": job_id, "phase": "still_qa", "success": True, "still_paths": []},
        )
        assert bad_cb.status_code == 401

        # 11. Closed-Loop QA Self-Healing on compile_error increments qa_attempts and returns retry_codegen
        fix_cb = client.post(
            "/api/jobs/internal/render-callback",
            headers={"X-Worker-Token": settings.INTERNAL_WORKER_TOKEN},
            json={
                "job_id": job_id,
                "phase": "compile_error",
                "success": False,
                "error_detail": "TS2304: Cannot find name 'Foo'",
            },
        )
        assert fix_cb.status_code == 200
        assert fix_cb.json()["action"] == "retry_codegen"
        assert fix_cb.json()["attempt"] == 1

        # 12. Test standard .md Agent Skill import + confirm all built-in skills are .md
        import_skill = b"---\nname: imported-cinema-skill\nversion: 2.0.0\ncategory: direction\nbadge: New\ndescription: Imported cinema guide\n---\n\n# Cinema\nUse slow pans."
        imp_res = client.post(
            "/api/skills/import",
            files={"file": ("imported-cinema-skill.md", import_skill, "text/markdown")},
        )
        assert imp_res.status_code == 201
        assert imp_res.json()["filename"] == "imported-cinema-skill.md"

        # Verify internal agent-driver skills (grill-me / superpowers) are hidden from public UI API
        # while staying active in skill_registry in the background
        from skills.registry import skill_registry

        all_skills = client.get("/api/skills").json()
        by_name = {s["name"]: s for s in all_skills}
        assert "grill-me" not in by_name
        assert "superpowers" not in by_name
        assert skill_registry.get("grill-me") is not None and skill_registry.get("grill-me").hidden is True
        assert skill_registry.get("superpowers") is not None and skill_registry.get("superpowers").hidden is True
        assert by_name["audio-reactive-remotion"]["source"] == "builtin"
        assert by_name["audio-reactive-remotion"]["filename"].endswith(".md")
        assert by_name["imported-cinema-skill"]["source"] == "agent_skill"
        assert (ROOT_DIR / ".skill" / "imported-cinema-skill.md").is_file()

        # Verify image edit validation rejects empty reference images cleanly
        empty_edit = client.post(
            "/api/images/edits",
            json={"prompt": "fuse images", "source_image_ids": []},
        )
        assert empty_edit.status_code == 422

        # Verify full job retry endpoint resets & re-runs cleanly
        retry_res = client.post(f"/api/jobs/{job_id}/retry")
        assert retry_res.status_code == 200
        assert retry_res.json()["status"] == "completed"

        # Clear any pre-existing creator memory before testing LangGraph StateGraph + ToolNode + Codex memory & compaction
        client.delete("/api/agent/sessions/memory")

        from langchain_core.language_models.chat_models import BaseChatModel
        from langchain_core.messages import AIMessage, ToolMessage
        from langchain_core.outputs import ChatGeneration, ChatResult
        import agents.orchestrator.tools as orch_tools_mod
        import services.agent_chat as agent_chat_mod

        captured_contexts: list[list] = []

        class FakeLangGraphRelayModel(BaseChatModel):
            turn_idx: int = 0
            gate: object = None

            @property
            def _llm_type(self) -> str:
                return "fake-langgraph-orchestrator"

            def bind_tools(self, tools, **kwargs):
                return self

            def _generate(self, messages, stop=None, run_manager=None, **kwargs):
                if self.gate is not None:
                    self.gate.wait(timeout=3.0)
                last_human = max((i for i, m in enumerate(messages) if m.type == "human"), default=-1)
                turn_has_tool = any(isinstance(m, ToolMessage) for m in messages[last_human + 1 :])
                if not turn_has_tool:
                    captured_contexts.append(list(messages))
                    if self.turn_idx == 1:
                        ai = AIMessage(
                            content="",
                            additional_kwargs={"reasoning": "先调用 lookup_song_info 查证歌曲真实原唱与歌词故事，同时记录用户偏好。"},
                            tool_calls=[
                                {
                                    "id": "tc_lookup_1",
                                    "name": "lookup_song_info",
                                    "args": {"query": "去北极忘记你"},
                                    "type": "tool_call",
                                },
                                {
                                    "id": "tc_mem_1",
                                    "name": "save_creator_memory",
                                    "args": {"fact": "用户偏好完全由代码推理生成的原创 16:9 视觉"},
                                    "type": "tool_call",
                                },
                                {
                                    "id": "tc_opt_1",
                                    "name": "offer_quick_options",
                                    "args": {
                                        "questions": [
                                            {
                                                "id": "q_mood",
                                                "question": "这首歌从雨伞下的冻伤走向极夜释怀，你想放大哪一段张力？",
                                                "options": ["克制孤寂的冰原缓推", "副歌情绪崩塌的冰裂极光"],
                                            }
                                        ]
                                    },
                                    "type": "tool_call",
                                },
                            ],
                        )
                        return ChatResult(generations=[ChatGeneration(message=ai)])
                    ai = AIMessage(
                        content="",
                        additional_kwargs={"reasoning": "结合已查证的 Gareth.T 歌词故事与用户选择，原创推理完整分镜并更新蓝图。"},
                        tool_calls=[
                            {
                                "id": "tc_bp_2",
                                "name": "update_creative_blueprint",
                                "args": {
                                    "title": "去北极忘记你",
                                    "artist": "Gareth.T",
                                    "duration_sec": 251.2,
                                    "song_confirmed": True,
                                    "story_confirmed": True,
                                    "song_genre": "松弛轻快 R&B / Funk 反差情歌",
                                    "song_story": "从站在伞下带着冻伤回忆过去，用轻快松弛的自嘲一路飞向北极点，却发现往南看回去所有方向都是回望。",
                                    "style_name": "极夜冰裂手写诗篇",
                                    "visual_prompt": "冰蓝雪雾、伞下微弱暖光残留与副歌极光冰裂分形",
                                    "lyric_style": "纤细衬线体如呵出的白雾渐现，重拍瞬间沿冰裂纹拆解飘散",
                                    "motion_style": "主歌长镜头匀速缓推，副歌随低频鼓点极光横扫切换",
                                    "render_mode": "pure_code",
                                    "aspect_ratio": "16:9",
                                    "timeline_storyboard": [
                                        {
                                            "scene_id": "scene_01",
                                            "section_label": "Intro",
                                            "title": "雨夜伞下与航线起飞",
                                            "start_sec": 0.0,
                                            "end_sec": 18.6,
                                            "lyric_range": "前奏氛围铺垫 → 站在伞下看着多少路人甲乙",
                                            "visual_design": "深蓝雨幕与极地纬度坐标线随鼓点缓缓浮现",
                                            "keyframes": [
                                                {
                                                    "time_sec": 0.0,
                                                    "visual_moment": "黑屏微光亮起，北纬刻度尺与曲名浮现",
                                                    "lyric_cue": "前奏第一拍",
                                                },
                                                {
                                                    "time_sec": 18.5,
                                                    "visual_moment": "雨伞轮廓收拢，冻伤暖橙光斑点亮第一句歌词",
                                                    "lyric_cue": "站在伞下看着多少路人甲乙",
                                                },
                                            ],
                                            "transition_in": "00:00.0 由深海蓝暗场渐显入画",
                                            "transition_out": "00:18.6 随人声第一字轻拍切入主歌",
                                            "camera_motion": "匀速极慢推镜",
                                            "lyric_design": "极细衬线白雾浮现",
                                        },
                                        {
                                            "scene_id": "scene_02",
                                            "section_label": "Verse & Chorus",
                                            "title": "冷词暖律的极地错别字",
                                            "start_sec": 18.6,
                                            "end_sec": 251.2,
                                            "lyric_range": "我们像个错别字 → 往南看回去",
                                            "visual_design": "Funk 律动坐标脉冲与朱红校对符号错位动画",
                                            "keyframes": [
                                                {
                                                    "time_sec": 41.4,
                                                    "visual_moment": "距离标尺拉远至 1km 刻线并抖动",
                                                    "lyric_cue": "但也许你嫌一公里还是太接近呢",
                                                },
                                                {
                                                    "time_sec": 78.0,
                                                    "visual_moment": "“我们像个错别字”中的“们”字掉落基线化作单数“我”",
                                                    "lyric_cue": "我们像个错别字",
                                                },
                                            ],
                                            "transition_in": "00:18.6 随低频贝斯律动平滑推入",
                                            "transition_out": "04:11.2 极地罗盘指针归零渐隐收尾",
                                            "camera_motion": "随贝斯弹性律动微幅呼吸",
                                            "lyric_design": "错别字单字掉落基线动画",
                                        },
                                    ],
                                    "ready_for_approval": True,
                                },
                                "type": "tool_call",
                            }
                        ],
                    )
                    return ChatResult(generations=[ChatGeneration(message=ai)])

                if self.turn_idx == 1:
                    ai = AIMessage(
                        content="已查到这首《去北极忘记你》原唱是 **Gareth.T（汤令山）**，易家扬作词，讲述的是带着冻伤在伞下回望旧爱、奔赴极寒完成告别的故事。",
                        additional_kwargs={"reasoning": "已拿到真实歌词，先和创作者确认核心情绪切入点。"},
                    )
                else:
                    ai = AIMessage(
                        content="明白，已经按《去北极忘记你》的真实故事为你原创写好 3 幕纯代码分镜方案，审阅没问题即可一键启动下游制作！",
                        additional_kwargs={"reasoning": "蓝图已通过工具写入，直接邀请创作者审阅批准。"},
                    )
                return ChatResult(generations=[ChatGeneration(message=ai)])

        turn_counter = {"n": 0, "gate": None}
        orig_model_builder = agent_chat_mod._build_orchestrator_chat_model
        orig_song_lookup = orch_tools_mod.lookup_song_database

        def fake_model_builder(*, provider_name, model_name, reasoning_effort="high"):
            turn_counter["n"] += 1
            return FakeLangGraphRelayModel(turn_idx=turn_counter["n"], gate=turn_counter["gate"])

        def fake_song_lookup(query: str):
            return {
                "found": True,
                "query": query,
                "track": "去北极忘记你",
                "artist": "Gareth.T",
                "duration_sec": 251.18,
                "synced_lyrics": "[00:18.56] 站在伞下看着多少路人甲乙\n[00:21.48] 带着冻伤想想过去不过如此而已\n[00:41.40] 你别怕我只会在老远里想念了",
                "summary": "《去北极忘记你》— Gareth.T（已获取 带时间轴歌词 + 04:11.2 + 5 条联网解析）",
                "raw": "曲目：《去北极忘记你》 | 原唱：Gareth.T | 总时长：251.2s (04:11.2) | [00:18.56] 站在伞下看着多少路人甲乙",
            }

        agent_chat_mod._build_orchestrator_chat_model = fake_model_builder
        orch_tools_mod.lookup_song_database = fake_song_lookup
        try:
            sess_res = client.post(
                "/api/agent/sessions",
                json={
                    "prompt": "去北极忘记你的mv制作纯代码",
                    "selected_skills": [],
                    "audio_upload_id": upload["id"],
                },
            )
            assert sess_res.status_code == 201
            sess = sess_res.json()
            assert sess["phase"] == "chatting"
            assert sess["proposed_plan"]["artist"] == "Gareth.T"
            assert sess["proposed_plan"]["scenes_outline"] == []
            assert sess["context_meta"]["memory_facts_count"] >= 1
            mem_res = client.get("/api/agent/sessions/memory")
            assert mem_res.status_code == 200
            assert "用户偏好完全由代码推理生成的原创 16:9 视觉" in mem_res.json()["facts"]
            assistant_msg_1 = [m for m in sess["messages"] if m["role"] == "assistant"][-1]
            assert "lookup_song_info" in assistant_msg_1["reasoning"]
            assert any(t["tool"] == "lookup_song_info" for t in assistant_msg_1["tool_traces"])
            assert len(sess["pending_questions"]) == 1

            # Reply Turn 2: verify LangGraph SqliteSaver persisted Turn 1's ToolMessage lyrics AND LangGraph Store memory!
            r1 = client.post(
                f"/api/agent/sessions/{sess['id']}/messages",
                json={"content": "选第二个，直接帮我原创出分镜方案"},
            )
            assert r1.status_code == 200
            assert r1.json()["phase"] == "awaiting_confirmation"
            assert r1.json()["proposed_plan"]["artist"] == "Gareth.T"
            assert r1.json()["proposed_plan"]["story_confirmed"] is True
            assert "白雾" in r1.json()["proposed_plan"]["lyric_style"]
            tl = r1.json()["proposed_plan"]["timeline_storyboard"]
            assert len(tl) == 2
            assert tl[0]["timecode_range"] == "00:00.0 - 00:18.6"
            assert len(tl[0]["keyframes"]) == 2
            assert tl[0]["keyframes"][1]["timecode"] == "00:18.5"
            assert len(r1.json()["proposed_plan"]["scenes_outline"]) == 2
            assert len(captured_contexts) == 2
            # Verify SystemMessage is 100% byte-identical across turns for maximum Prompt KV-Cache hit rate!
            assert str(captured_contexts[0][0].content) == str(captured_contexts[1][0].content)
            turn2_joined = "\n".join(str(m.content) for m in captured_contexts[1])
            assert "用户偏好完全由代码推理生成的原创 16:9 视觉" in turn2_joined
            assert "站在伞下看着多少路人甲乙" in turn2_joined  # Turn 1 ToolMessage lyrics persisted in SqliteSaver!
            assert "去北极忘记你" in turn2_joined

            # Verify all 3 specialist agents are real LangChain 1.2 create_agent CompiledStateGraphs
            from agents.specialists.scene_coder import build_scene_coder_agent
            from agents.specialists.style_director import build_style_director_agent
            from agents.specialists.visual_critic import build_visual_critic_agent
            from langgraph.graph.state import CompiledStateGraph

            dummy_llm = FakeLangGraphRelayModel(turn_idx=1)
            assert isinstance(build_style_director_agent(dummy_llm, system_prompt="director"), CompiledStateGraph)
            assert isinstance(build_scene_coder_agent(dummy_llm, system_prompt="coder"), CompiledStateGraph)
            assert isinstance(build_visual_critic_agent(dummy_llm, system_prompt="critic"), CompiledStateGraph)

            # Verify Codex manual context compaction (/compact endpoint)
            assert r1.json()["context_meta"]["can_compact"] is True
            comp_res = client.post(f"/api/agent/sessions/{sess['id']}/compact")
            assert comp_res.status_code == 200
            comp_meta = comp_res.json()["context_meta"]
            assert comp_meta["has_checkpoint"] is True
            assert comp_meta["compacted_messages"] == 2
            assert comp_meta["active_messages"] == 2

            # Verify true SSE streaming endpoint (/api/agent/sessions/stream) emits live events & persists session
            turn_counter["n"] = 0
            with client.stream(
                "POST",
                "/api/agent/sessions/stream",
                json={"prompt": "去北极忘记你的mv制作纯代码", "selected_skills": []},
            ) as sse_res:
                assert sse_res.status_code == 200
                assert "text/event-stream" in (sse_res.headers.get("content-type") or "")
                sse_body = "".join(sse_res.iter_text())
            assert "event: meta" in sse_body
            assert "event: session" in sse_body
            assert "event: tool_end" in sse_body
            assert "event: done" in sse_body
            assert "Gareth.T" in sse_body

            # Verify detached background execution SURVIVES early SSE disconnect (GeneratorExit on browser F5!)
            # and supports live replayable re-attach via GET /api/agent/sessions/{id}/stream!
            import json as _json
            import threading as _threading
            from domain.schemas import AgentSessionCreate

            gate = _threading.Event()
            turn_counter["n"] = 0
            turn_counter["gate"] = gate

            gen = agent_chat_mod.create_agent_session_stream(
                "director",
                AgentSessionCreate(prompt="去北极忘记你的mv制作纯代码", selected_skills=[]),
            )
            frame1 = next(gen)
            frame2 = next(gen)
            assert "event: meta" in frame1
            assert "event: session" in frame2
            sess_data_line = [ln for ln in frame2.splitlines() if ln.startswith("data:")][0]
            detached_sess = _json.loads(sess_data_line[5:].strip())["session"]
            detached_sid = detached_sess["id"]
            assert detached_sess["active_run"]["status"] == "running"

            # Simulate abrupt client disconnect (page refresh / tab switch) mid-stream!
            gen.close()

            # Immediately after client disconnected, the detached worker is STILL running on backend!
            active_runs_res = client.get("/api/agent/sessions/active-runs")
            assert active_runs_res.status_code == 200
            active_ids = [r["session_id"] for r in active_runs_res.json()["runs"]]
            assert detached_sid in active_ids

            # Unblock the background LLM call and re-attach via GET /api/agent/sessions/{id}/stream!
            gate.set()
            with client.stream("GET", f"/api/agent/sessions/{detached_sid}/stream") as reattach_res:
                assert reattach_res.status_code == 200
                reattached_body = "".join(reattach_res.iter_text())
            assert "event: meta" in reattached_body
            assert "event: tool_end" in reattached_body
            assert "event: done" in reattached_body
            assert "Gareth.T" in reattached_body

            # Confirm persisted session has assistant reply and no active_run left
            final_detached = client.get(f"/api/agent/sessions/{detached_sid}").json()
            assert final_detached["active_run"] is None
            assert any(m["role"] == "assistant" and "Gareth.T" in m["content"] for m in final_detached["messages"])
            turn_counter["gate"] = None
        finally:
            agent_chat_mod._build_orchestrator_chat_model = orig_model_builder
            orch_tools_mod.lookup_song_database = orig_song_lookup

        # Confirm plan -> launches real MVJob with free-form AI-inferred typography & motion!
        conf = client.post(f"/api/agent/sessions/{sess['id']}/confirm", json={})
        assert conf.status_code == 200
        assert conf.json()["session"]["phase"] == "launched"
        assert conf.json()["job"]["status"] == "completed"

        # Clean up test memory & skills
        assert client.delete("/api/agent/sessions/memory").status_code == 200
        assert client.get("/api/agent/sessions/memory").json()["facts"] == []
        assert client.delete("/api/skills/vaporwave-glitch-mv").status_code == 200
        assert client.delete("/api/skills/imported-cinema-skill").status_code == 200

        # Verify Per-User Multi-Vendor & Third-Party Provider Hub (/api/user-providers)
        presets_res = client.get("/api/user-providers/presets")
        assert presets_res.status_code == 200
        preset_vendors = {p["vendor"]: p for p in presets_res.json()["presets"]}
        assert {"openai", "anthropic", "google", "deepseek", "qwen", "kimi", "zhipu", "xai", "openrouter", "siliconflow", "custom"}.issubset(preset_vendors.keys())
        assert "claude-sonnet-5-6" in [m["id"] for m in preset_vendors["anthropic"]["models"]]
        assert "gemini-4-carbon" in [m["id"] for m in preset_vendors["google"]["models"]]

        add_up = client.post(
            "/api/user-providers",
            json={
                "vendor": "anthropic",
                "display_name": "我的 Claude 官方",
                "base_url": "https://api.anthropic.com/v1",
                "api_key": "sk-ant-test-secret-9999",
                "protocol": "anthropic",
                "capability": "llm",
                "default_model": "claude-sonnet-5-6",
                "is_default": True,
                "auto_sync": False,
            },
        )
        assert add_up.status_code == 201
        created_up = add_up.json()
        assert created_up["has_api_key"] is True
        assert "sk-ant-test-secret-9999" not in str(created_up)  # Never leaks raw API key!
        assert created_up["api_key_masked"].endswith("9999")

        # Verify /api/models merges this user's own provider FIRST & uses it as user's default!
        my_models = client.get("/api/models").json()
        assert my_models["default_provider"] == created_up["provider_key"]
        assert my_models["default_model"] == "claude-sonnet-5-6"
        assert my_models["llm_providers"][0]["source"] == "user"
        assert my_models["llm_providers"][0]["id"] == created_up["provider_key"]

        # Verify ProviderService resolves this user's provider & key cleanly
        from infrastructure.providers.registry import provider_service

        rp, rm = provider_service.resolve_model(created_up["provider_key"], None, owner="director")
        assert rp == created_up["provider_key"]
        assert rm == "claude-sonnet-5-6"
        assert provider_service.is_configured(created_up["provider_key"], owner="director") is True

        # Clean up user provider
        assert client.delete(f"/api/user-providers/{created_up['id']}").status_code == 200
        assert client.get("/api/user-providers").json()["providers"] == []
