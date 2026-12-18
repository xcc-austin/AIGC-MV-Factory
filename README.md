# AIGC MV Factory Studio

纯 AI 写代码驱动的歌曲 MV 自动化加工厂（FastAPI + LangGraph + Redis + RabbitMQ + Remotion + Next.js）。

## 快速启动

### 1. 配置环境变量
```bash
cp .env.example .env
# 填入你的 OPENAI_API_KEY / OPENAI_BASE_URL 及可选 GPT_IMAGE_API_KEY / GPT_IMAGE_BASE_URL
```

### 2. 启动基础设施（PostgreSQL + Redis + RabbitMQ）
```bash
docker compose -f infra/docker-compose.yml up postgres redis rabbitmq -d
```
- RabbitMQ 管理后台：`http://localhost:15672`（账号密码均为 `mvfactory`）
- PostgreSQL 端口：`5434`（不与原项目 `5433` 冲突）
- Redis 端口：`6379`

### 3. 启动后端 API 与 Python 工厂 Worker
```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
# 终端 1：启动 API
uvicorn main:app --reload --port 8002
# 终端 2：启动 RabbitMQ 工厂消费节点
python -m workers.factory_worker
```

### 4. 启动 Remotion 渲染 Worker
```bash
cd renderer
npm install
npm run worker
```

### 5. 启动现代化 Studio 前端
```bash
cd frontend
npm install
npm run dev
# 访问 http://localhost:3001 （默认账号密码 director / director）
```

> 也可以一键用 Docker Compose 启动全栈：`docker compose -f infra/docker-compose.yml up --build`
