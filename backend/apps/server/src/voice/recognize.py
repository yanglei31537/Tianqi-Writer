"""Local dictation worker. One header and a fixed-length PCM buffer per request."""
import json
import os
from pathlib import Path
import sys
import subprocess
import re


def send(result):
    # No diagnostic may include the recording, transcript, or book vocabulary.
    print(json.dumps(result, ensure_ascii=True), flush=True)


def available_accelerator():
    """Use the pre-existing CUDA libraries only when the first GPU has headroom."""
    if os.name != "nt" or os.environ.get("TIANQI_SPEECH_CPU") == "1":
        return False
    libraries = Path(sys.prefix) / "Lib" / "site-packages" / "torch" / "lib"
    if not all((libraries / file).is_file() for file in ("cublas64_12.dll", "cudnn64_9.dll")):
        return False
    try:
        smi = Path(os.environ["SystemRoot"]) / "System32" / "nvidia-smi.exe"
        free = subprocess.check_output(
            [str(smi), "--id=0", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
            timeout=3, creationflags=subprocess.CREATE_NO_WINDOW, stderr=subprocess.DEVNULL,
        )
        if int(free.strip()) < 4096:
            return False
    except (ValueError, OSError, KeyError, subprocess.SubprocessError):
        return False
    os.environ["PATH"] = str(libraries) + os.pathsep + os.environ.get("PATH", "")
    return True


def open_recognizer(accelerated):
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["TOKENIZERS_PARALLELISM"] = "false"
    # CTranslate2's optional format converters eagerly import training packages.
    # Only this short-lived worker is affected. Inference is native CTranslate2.
    for package in ("torch", "transformers", "tensorflow"):
        sys.modules[package] = None
    from faster_whisper import WhisperModel
    model_dir = Path(sys.argv[1])
    if not all((model_dir / name).is_file() for name in ("model.bin", "tokenizer.json", "config.json")):
        raise FileNotFoundError
    return WhisperModel(
        str(model_dir), device="cuda" if accelerated else "cpu",
        compute_type="float16" if accelerated else "int8",
        cpu_threads=min(8, max(1, (os.cpu_count() or 2) // 2)),
        local_files_only=True,
    )


def transcribe(model, pcm, names):
    import numpy as np
    samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
    # Silence should not cause Whisper to repeat its prompt. Let the speech
    # detector retain soft syllables and natural pauses in a longer utterance.
    if np.max(np.abs(samples)) < 0.0005:
        return ""
    prompt = "以下是普通话口述的简体中文，保留原话，使用中文标点。"
    if names:
        prompt += "可能出现的专名有" + "、".join(names) + "。"
    segments, _info = model.transcribe(
        samples, language="zh", task="transcribe", initial_prompt=prompt,
        vad_filter=True,
        vad_parameters=dict(threshold=0.38, min_speech_duration_ms=120,
                            min_silence_duration_ms=750, speech_pad_ms=320),
        beam_size=4, temperature=0.0, condition_on_previous_text=False,
        without_timestamps=False,
    )
    parts = []
    last_end = 0.0
    for segment in segments:
        phrase = segment.text.strip()
        if not phrase or phrase.rstrip("。") == prompt.rstrip("。"):
            continue
        if parts and segment.start - last_end > 2.0:
            parts.append("\n")
        elif parts and parts[-1][-1].isascii() and parts[-1][-1].isalnum() and phrase[0].isascii() and phrase[0].isalnum():
            parts.append(" ")
        parts.append(phrase)
        last_end = segment.end
    transcript = "".join(parts).strip()
    # Correct ASCII punctuation between Han characters, preserving decimals and English.
    marks = {",": "，", "?": "？", "!": "！", ":": "：", ";": "；"}
    return re.sub(r"(?<=[\u3400-\u9fff])([,?!:;]) *(?=[\u3400-\u9fff]|$)",
                  lambda m: marks[m[1]], transcript)


def recognize_one(header, stream):
    global recognizer, accelerated
    args = json.loads(header)
    size = args["bytes"]
    if not isinstance(size, int) or not 6400 <= size <= 180 * 32000 or size % 2:
        raise ValueError
    pcm = stream.read(size)
    if len(pcm) != size:
        raise ValueError
    try:
        text = transcribe(recognizer, pcm, args["names"])
    except RuntimeError:
        if not accelerated:
            raise
        accelerated = False
        recognizer = None
        recognizer = open_recognizer(False)
        text = transcribe(recognizer, pcm, args["names"])
    send({"text": text} if text else {"code": "no_speech"})


if __name__ == "__main__":
    try:
        accelerated = available_accelerator()
        try:
            recognizer = open_recognizer(accelerated)
        except (RuntimeError, OSError):
            if not accelerated:
                raise
            accelerated = False
            recognizer = open_recognizer(False)
    except Exception:
        send({"code": "unavailable"})
        sys.exit(1)
    source = sys.stdin.buffer
    while True:
        line = source.readline(8192)
        if not line:
            break
        try:
            recognize_one(line, source)
        except Exception:
            send({"code": "recognition_failed"})
            break
