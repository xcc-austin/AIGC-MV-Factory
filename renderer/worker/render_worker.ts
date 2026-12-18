import amqplib from "amqplib";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import Redis from "ioredis";

const RABBITMQ_URL = process.env.RABBITMQ_URL || "amqp://mvfactory:mvfactory@localhost:5672/";
const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379/0";
const BACKEND_URL = process.env.BACKEND_INTERNAL_URL || "http://localhost:8002";
const WORKER_TOKEN = process.env.INTERNAL_WORKER_TOKEN || "mv-factory-dev-worker-token";
const ROOT_DIR = path.resolve(process.cwd(), "..");
const QUEUE_RENDER_EXECUTE = "mv.render.execute";
const EXCHANGE_NAME = "mv.factory.exchange";
const DLX_NAME = "mv.factory.dlx";
const DLQ_NAME = "mv.factory.dlq";

interface RenderTask {
  job_id: string;
  phase: string;
  bundle_path: string;
  entry_path?: string;
  short_id: string;
}

interface CallbackResponse {
  ok: boolean;
  passed?: boolean;
  action?: "continue" | "retry_codegen" | "abort_cancelled" | "failed" | "done";
}

const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: true });
redis.on("error", (err) => console.warn("[render-worker] redis warning:", err.message));

async function isCancelled(jobId: string): Promise<boolean> {
  try {
    return (await redis.get(`mv:job:${jobId}:cancelled`)) === "1";
  } catch {
    return false;
  }
}

async function publishProgress(jobId: string, progress: number, message: string) {
  const payload = {
    type: "job_progress",
    job_id: jobId,
    status: "rendering",
    stage_progress: progress,
    current_message: message,
    timestamp: Date.now() / 1000,
  };
  try {
    await redis.setex(`mv:job:${jobId}:progress`, 86400, JSON.stringify(payload));
    await redis.publish(`mv:job:${jobId}:events`, JSON.stringify(payload));
    await redis.publish("mv:factory:events", JSON.stringify(payload));
  } catch {
    // Redis optional during degraded runs
  }
}

async function notifyBackend(body: Record<string, unknown>): Promise<CallbackResponse> {
  const res = await fetch(`${BACKEND_URL}/api/jobs/internal/render-callback`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Worker-Token": WORKER_TOKEN,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Backend callback HTTP ${res.status}`);
  }
  return (await res.json()) as CallbackResponse;
}

function runCommand(cmd: string, args: string[], onLine?: (line: string) => void): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: process.cwd(), env: process.env });
    let output = "";
    const handleChunk = (chunk: Buffer) => {
      const text = chunk.toString("utf-8");
      output += text;
      if (onLine) {
        for (const line of text.split(/\r?\n/)) {
          if (line.trim()) onLine(line.trim());
        }
      }
    };
    child.stdout.on("data", handleChunk);
    child.stderr.on("data", handleChunk);
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });
}

async function processRenderTask(task: RenderTask) {
  const { job_id: jobId, bundle_path: bundlePath, short_id: shortId } = task;
  if (await isCancelled(jobId)) {
    console.log(`[render-worker] job=${jobId} already cancelled, skipping`);
    return;
  }

  console.log(`[render-worker] starting isolated job=${jobId}`);
  const bundle = JSON.parse(fs.readFileSync(bundlePath, "utf-8"));
  const entryPath = task.entry_path || bundle.entry_path || `src/generated/job_${shortId}/entry.tsx`;
  const absEntryPath = path.join(process.cwd(), entryPath);
  if (!fs.existsSync(absEntryPath)) {
    throw new Error(`Isolated entry file missing: ${absEntryPath}`);
  }

  // 1. TypeScript Compile Gate (triggers backend QA self-healing if compilation fails)
  await publishProgress(jobId, 85, "Render Worker 正在执行 TypeScript 编译门禁检查 (tsc --noEmit)...");
  const tsc = await runCommand("npx", ["tsc", "--noEmit"]);
  if (tsc.code !== 0) {
    console.error(`[render-worker] tsc failed for job=${jobId}\n${tsc.output}`);
    const cb = await notifyBackend({
      job_id: jobId,
      phase: "compile_error",
      success: false,
      error_detail: tsc.output.slice(-2400),
    });
    console.log(`[render-worker] compile_error action=${cb.action}`);
    return;
  }

  const propsPath = path.join(ROOT_DIR, "workspace", "jobs", jobId, "remotion_props.json");
  const propsPayload = {
    jobId,
    title: bundle.title,
    artist: bundle.artist,
    fps: bundle.fps,
    aspectRatio: bundle.aspect_ratio,
    durationInFrames: bundle.duration_in_frames,
    audioPublicPath: bundle.audio_public_path,
    blueprint: bundle.blueprint,
    style: bundle.style,
  };
  fs.writeFileSync(propsPath, JSON.stringify(propsPayload), "utf-8");

  // 2. Keyframe Still Extraction using isolated per-job entry point
  await publishProgress(jobId, 88, "正在抽取 3 张关键帧截图供多模态视觉质检...");
  const stillsDir = path.join(ROOT_DIR, "workspace", "jobs", jobId, "stills");
  fs.mkdirSync(stillsDir, { recursive: true });
  const totalFrames = Number(bundle.duration_in_frames || 180);
  const sampleFrames = [
    Math.min(15, Math.floor(totalFrames * 0.1)),
    Math.floor(totalFrames * 0.5),
    Math.floor(totalFrames * 0.8),
  ];
  const relStillPaths: string[] = [];

  for (let i = 0; i < sampleFrames.length; i++) {
    if (await isCancelled(jobId)) return;
    const outPng = path.join(stillsDir, `still_${i + 1}.png`);
    const stillRes = await runCommand("npx", [
      "remotion",
      "still",
      entryPath,
      "MVFactoryMain",
      outPng,
      `--frame=${sampleFrames[i]}`,
      `--props=${propsPath}`,
    ]);
    if (stillRes.code === 0 && fs.existsSync(outPng)) {
      relStillPaths.push(path.relative(ROOT_DIR, outPng));
    }
  }

  const qaDecision = await notifyBackend({
    job_id: jobId,
    phase: "still_qa",
    success: true,
    still_paths: relStillPaths,
  });

  if (qaDecision.action === "retry_codegen" || qaDecision.action === "abort_cancelled") {
    console.log(`[render-worker] stopping current render pass for job=${jobId}, action=${qaDecision.action}`);
    return;
  }

  // 3. Full MP4 Render (per-job isolated entry point, zero cross-job overwrite)
  await publishProgress(jobId, 92, "视觉质检通过，正在进行 Remotion 全帧渲染与音频合成...");
  const rendersDir = path.join(ROOT_DIR, "workspace", "renders");
  fs.mkdirSync(rendersDir, { recursive: true });
  const outputMp4 = path.join(rendersDir, `${jobId}.mp4`);

  const renderRes = await runCommand(
    "npx",
    [
      "remotion",
      "render",
      entryPath,
      "MVFactoryMain",
      outputMp4,
      `--props=${propsPath}`,
      "--codec=h264",
    ],
    (line) => {
      const match = line.match(/(\d{1,3})%/);
      if (match) {
        const pct = Number(match[1]);
        const mapped = Math.min(99, 92 + Math.round(pct * 0.07));
        void publishProgress(jobId, mapped, `Remotion 渲染进度：${pct}%`);
      }
    },
  );

  if (renderRes.code !== 0 || !fs.existsSync(outputMp4)) {
    await notifyBackend({
      job_id: jobId,
      phase: "final_render",
      success: false,
      error_detail: renderRes.output.slice(-2400),
    });
    return;
  }

  const relMp4 = path.relative(ROOT_DIR, outputMp4);
  await notifyBackend({
    job_id: jobId,
    phase: "final_render",
    success: true,
    output_video_path: relMp4,
  });
  console.log(`[render-worker] completed job=${jobId} output=${relMp4}`);
}

async function startWorker() {
  console.log(`[render-worker] connecting to RabbitMQ: ${RABBITMQ_URL}`);
  while (true) {
    try {
      const conn = await amqplib.connect(RABBITMQ_URL);
      const ch = await conn.createChannel();
      await ch.assertExchange(DLX_NAME, "direct", { durable: true });
      await ch.assertQueue(DLQ_NAME, { durable: true });
      await ch.bindQueue(DLQ_NAME, DLX_NAME, DLQ_NAME);
      await ch.assertExchange(EXCHANGE_NAME, "topic", { durable: true });
      await ch.assertQueue(QUEUE_RENDER_EXECUTE, {
        durable: true,
        arguments: {
          "x-dead-letter-exchange": DLX_NAME,
          "x-dead-letter-routing-key": DLQ_NAME,
        },
      });
      await ch.bindQueue(QUEUE_RENDER_EXECUTE, EXCHANGE_NAME, QUEUE_RENDER_EXECUTE);
      await ch.prefetch(1);
      console.log(`[render-worker] listening on queue=${QUEUE_RENDER_EXECUTE}`);

      await new Promise<void>((resolve, reject) => {
        conn.on("close", resolve);
        conn.on("error", reject);
        ch.consume(QUEUE_RENDER_EXECUTE, async (msg) => {
          if (!msg) return;
          try {
            const payload = JSON.parse(msg.content.toString("utf-8")) as RenderTask;
            await processRenderTask(payload);
            ch.ack(msg);
          } catch (err) {
            console.error("[render-worker] task failed:", err);
            ch.nack(msg, false, false);
          }
        });
      });
    } catch (err) {
      console.warn("[render-worker] RabbitMQ disconnected, retrying in 3s...", (err as Error).message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

void startWorker();
