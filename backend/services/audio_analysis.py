from __future__ import annotations

import math
import re
import shutil
import subprocess
import wave
from pathlib import Path

import numpy as np

from domain.schemas import AudioBlueprint, AudioSection, LyricLine


TARGET_SR = 22050
LRC_LINE_RE = re.compile(r"\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)")


def _decode_wav(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as wf:
        sr = wf.getframerate()
        n_channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        n_frames = wf.getnframes()
        raw = wf.readframes(n_frames)

    if sampwidth == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif sampwidth == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"不支持的 WAV 位深: {sampwidth * 8}-bit")

    if n_channels > 1:
        data = data.reshape(-1, n_channels).mean(axis=1)
    return data, sr


def _decode_with_ffmpeg(path: Path) -> tuple[np.ndarray, int]:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("当前环境未安装 ffmpeg，无法解码非 WAV 音频（请上传 WAV 或在 Docker 中运行）")
    cmd = [
        ffmpeg,
        "-v",
        "error",
        "-i",
        str(path),
        "-f",
        "f32le",
        "-acodec",
        "pcm_f32le",
        "-ac",
        "1",
        "-ar",
        str(TARGET_SR),
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True, check=False)
    if proc.returncode != 0 or not proc.stdout:
        raise RuntimeError(f"ffmpeg 音频解码失败: {proc.stderr.decode('utf-8', errors='ignore')[:300]}")
    return np.frombuffer(proc.stdout, dtype=np.float32), TARGET_SR


def load_mono_audio(path: Path) -> tuple[np.ndarray, int]:
    if path.suffix.lower() == ".wav":
        return _decode_wav(path)
    return _decode_with_ffmpeg(path)


def _normalize(arr: np.ndarray) -> list[float]:
    if arr.size == 0:
        return []
    peak = float(np.max(arr))
    if peak <= 1e-8:
        return [0.0 for _ in arr]
    return [round(float(val / peak), 4) for val in arr]


def _estimate_bpm_and_beats(energy_10hz: np.ndarray, duration_sec: float) -> tuple[float, list[float], list[float]]:
    if energy_10hz.size < 16 or duration_sec < 2.0:
        bpm = 120.0
        step = 60.0 / bpm
        beats = [round(t, 3) for t in np.arange(0.0, max(duration_sec, 1.0), step)]
        return bpm, beats, beats[::4]

    onset = np.maximum(0.0, np.diff(energy_10hz, prepend=energy_10hz[0]))
    onset_centered = onset - np.mean(onset)
    corr = np.correlate(onset_centered, onset_centered, mode="full")[onset_centered.size - 1 :]

    # Search lag for 70 BPM (0.857s -> ~8.6 frames) to 175 BPM (0.343s -> ~3.4 frames) at 10Hz
    min_lag = max(3, int(round(60.0 / 175.0 * 10)))
    max_lag = min(corr.size - 1, int(round(60.0 / 70.0 * 10)))
    if max_lag > min_lag and np.max(corr[min_lag : max_lag + 1]) > 1e-6:
        best_lag = int(min_lag + np.argmax(corr[min_lag : max_lag + 1]))
        bpm = round(600.0 / best_lag, 1)
    else:
        bpm = 120.0

    bpm = float(np.clip(bpm, 72.0, 172.0))
    beat_interval = 60.0 / bpm

    # Snap phase offset to strongest onset within first beat interval
    first_window = max(1, int(round(beat_interval * 10)))
    phase = float(np.argmax(onset[:first_window])) * 0.1 if onset.size >= first_window else 0.0

    beats: list[float] = []
    t = phase
    while t < duration_sec:
        beats.append(round(t, 3))
        t += beat_interval
    downbeats = beats[::4]
    return bpm, beats, downbeats


def _segment_sections(energy_10hz: list[float], duration_sec: float) -> list[AudioSection]:
    if duration_sec <= 0.1:
        return []

    target_count = max(2, min(6, int(round(duration_sec / 12.0)) or 3))
    labels_by_count = {
        2: ["intro", "chorus"],
        3: ["intro", "chorus", "outro"],
        4: ["intro", "verse", "chorus", "outro"],
        5: ["intro", "verse", "pre_chorus", "chorus", "outro"],
        6: ["intro", "verse", "pre_chorus", "chorus", "bridge", "outro"],
    }
    labels = labels_by_count[target_count]
    seg_len = duration_sec / target_count
    sections: list[AudioSection] = []
    for idx, label in enumerate(labels):
        start_sec = round(idx * seg_len, 2)
        end_sec = round(duration_sec if idx == target_count - 1 else (idx + 1) * seg_len, 2)
        s_idx = int(start_sec * 10)
        e_idx = max(s_idx + 1, int(end_sec * 10))
        chunk = energy_10hz[s_idx:e_idx] or [0.5]
        avg_e = round(sum(chunk) / len(chunk), 3)
        peak_e = round(max(chunk), 3)
        sections.append(
            AudioSection(
                id=f"sec_{idx + 1:02d}",
                label=label,
                start_sec=start_sec,
                end_sec=end_sec,
                avg_energy=avg_e,
                peak_energy=peak_e,
            )
        )
    return sections


def parse_lyrics(lyrics_text: str, duration_sec: float) -> list[LyricLine]:
    raw_lines = [line.strip() for line in lyrics_text.splitlines() if line.strip()]
    if not raw_lines:
        return []

    timed: list[tuple[float, str]] = []
    for line in raw_lines:
        matches = list(LRC_LINE_RE.finditer(line))
        if matches:
            text = matches[-1].group(4).strip()
            if not text:
                continue
            for m in matches:
                mins = int(m.group(1))
                secs = int(m.group(2))
                frac_raw = m.group(3) or "0"
                frac = int(frac_raw) / (10 ** len(frac_raw))
                timed.append((mins * 60.0 + secs + frac, text))

    if timed:
        timed.sort(key=lambda item: item[0])
        result: list[LyricLine] = []
        for idx, (start_sec, text) in enumerate(timed):
            next_start = timed[idx + 1][0] if idx + 1 < len(timed) else min(duration_sec, start_sec + 4.0)
            end_sec = max(start_sec + 0.6, min(duration_sec, next_start - 0.05))
            result.append(LyricLine(start_sec=round(start_sec, 2), end_sec=round(end_sec, 2), text=text))
        return result

    # Plain-text lyrics: distribute gracefully across the song body
    start_pad = min(2.0, duration_sec * 0.08)
    usable = max(1.0, duration_sec - start_pad * 1.5)
    step = usable / len(raw_lines)
    return [
        LyricLine(
            start_sec=round(start_pad + idx * step, 2),
            end_sec=round(min(duration_sec, start_pad + (idx + 0.92) * step), 2),
            text=line,
        )
        for idx, line in enumerate(raw_lines)
    ]


def analyze_audio_file(audio_path: Path, lyrics_text: str = "") -> AudioBlueprint:
    samples, sr = load_mono_audio(audio_path)
    duration_sec = round(float(samples.size / sr), 2) if sr > 0 else 0.0

    # 10 Hz framing for energy, bass (<200Hz), and high (>3000Hz) curves
    hop = max(1, int(sr * 0.1))
    win = max(256, min(2048, hop * 2))
    n_frames = max(1, math.ceil(samples.size / hop))

    rms_vals = np.zeros(n_frames, dtype=np.float32)
    bass_vals = np.zeros(n_frames, dtype=np.float32)
    high_vals = np.zeros(n_frames, dtype=np.float32)

    freqs = np.fft.rfftfreq(win, d=1.0 / sr)
    bass_mask = (freqs >= 25.0) & (freqs <= 220.0)
    high_mask = freqs >= 2800.0
    hann = np.hanning(win).astype(np.float32)

    for idx in range(n_frames):
        start = idx * hop
        frame = samples[start : start + win]
        if frame.size < win:
            frame = np.pad(frame, (0, win - frame.size))
        rms_vals[idx] = float(np.sqrt(np.mean(frame * frame) + 1e-12))
        spec = np.abs(np.fft.rfft(frame * hann))
        bass_vals[idx] = float(np.mean(spec[bass_mask])) if np.any(bass_mask) else 0.0
        high_vals[idx] = float(np.mean(spec[high_mask])) if np.any(high_mask) else 0.0

    energy_curve = _normalize(rms_vals)
    bass_curve = _normalize(bass_vals)
    high_curve = _normalize(high_vals)

    # 160-bar waveform peaks for modern UI canvas visualization
    bars = 160
    chunk_size = max(1, samples.size // bars)
    peaks = np.array(
        [
            float(np.max(np.abs(samples[i * chunk_size : (i + 1) * chunk_size])))
            if i * chunk_size < samples.size
            else 0.0
            for i in range(bars)
        ],
        dtype=np.float32,
    )
    waveform_peaks = _normalize(peaks)

    bpm, beat_times, downbeat_times = _estimate_bpm_and_beats(rms_vals, duration_sec)
    sections = _segment_sections(energy_curve, duration_sec)
    lyrics = parse_lyrics(lyrics_text, duration_sec)

    return AudioBlueprint(
        duration_sec=duration_sec,
        sample_rate=sr,
        bpm=bpm,
        beat_times=beat_times,
        downbeat_times=downbeat_times,
        energy_curve=energy_curve,
        bass_curve=bass_curve,
        high_curve=high_curve,
        waveform_peaks=waveform_peaks,
        sections=sections,
        lyrics=lyrics,
    )
