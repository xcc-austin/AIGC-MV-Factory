# AIGC MV Factory Architecture

基于 `AIGC Director Studio` 的 Provider 与生图基础设施重构而成的 **纯 AI 代码驱动歌曲 MV 加工厂**。

## 核心架构图

```text
Browser (Next.js Modern Studio UI :3001)
   │  REST + SSE (/api/backend/*)
   ▼
FastAPI Control Plane (:8002)
   ├── PostgreSQL (:5434)   持久化 StyleProfile / MVJob / GeneratedImage / LangGraph Checkpoint
   ├── Redis (:6379)        任务实时进度缓存 / 分布式锁 / PubSub 广播 (驱动前端 SSE 实时推送)
   └── RabbitMQ (:5672)     跨语言异步任务队列 + 死信队列 (DLQ)
         │
         ├──► [mv.pipeline.run]  ──► Python Factory Worker
         │                            1. Audio DSP 解析 (BPM/Beat/Energy/Sections/LRC 逐行逐字对齐)
         │                            2. LangGraph Style Director Agent (融合用户自定义 StyleProfile)
         │                            3. 可选 Hybrid 生图 (复用 OpenAIImageProvider 生成背景/贴图/封面)
         │                            4. LangGraph Scene Coder Agent (生成 Remotion TSX 场景代码)
         │                            5. 投递渲染/抽帧任务到 RabbitMQ -> [mv.render.execute]
         │
         └──► [mv.render.execute] ──► Node Remotion Render Worker
                                      1. TypeScript 编译门禁 (`tsc --noEmit`)
                                      2. 关键帧抽帧 (`remotion still`) + 回调视觉 QA 闭环
                                      3. 最终渲染 (`remotion render`) + FFmpeg 音频合流
                                      4. 通过 Redis Pub/Sub 实时回传进度帧率与成片路径
```

## 复用自 `AIGC Director Studio` 的核心资产
1. `backend/infrastructure/providers/openai_compatible.py` & `chat_model.py` & `registry.py`（支持 OpenAI Responses API / Chat Completions 自动回退与多模态 `input_image` 审片）。
2. `backend/infrastructure/providers/openai_image.py` & `services/image_generation.py` & `controllers/images.py`（完整生图/修图/会话/重试能力，既独立作为 **Image Studio**，也供 MV 流水线混合生图模式调用）。
3. `backend/infrastructure/passwords.py` & `services/auth.py`（会话认证体系）。

## 用户完全自定义风格体系（Style Profile）
摒弃单一 IP 写死设定，所有视觉维度均由用户在前端自由定义并持久化：
- **视觉概念与导演指令**（自然语言 Prompt + 负面排除词）
- **自定义色板**（Background / Primary / Secondary / Accent / Text Hex）
- **视觉模式**：`pure_code`（纯代码 Shader/粒子/几何/动态排版）或 `hybrid_image`（纯代码 + AI 生图底图/贴图/封面）
- **节奏响应参数**：节拍冲击强度（Beat Reactivity）、镜头运镜强度（Camera Motion）、粒子/图形密度（Visual Density）、歌词排版动效（Kinetic / Minimal / Brutalist / Subtitles / LyricCard）
- **输出规格**：画幅（16:9 / 9:16 / 1:1）、帧率（30 / 60 fps）、参考图绑定
