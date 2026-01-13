#!/usr/bin/env python3
"""
Video generation wrapper for yt-factory.

Uses diffusers for low-VRAM video generation on Mac M1/M2/M3.
Optimized for 16GB unified memory with memory-efficient models.

Usage:
    python generate-video.py --prompt "a tardigrade in space" --output out.mp4 --duration 3
"""

import argparse
import json
import os
import sys
import subprocess
import time
from pathlib import Path

# Wan2GP installation path
WAN2GP_DIR = Path.home() / ".yt-factory" / "wan2gp" / "Wan2GP"
VENV_PYTHON = Path.home() / ".yt-factory" / "wan2gp" / "venv" / "bin" / "python"

# Models in order of preference (smaller/more efficient first)
MODELS = [
    {
        "id": "cerspense/zeroscope_v2_576w",
        "name": "Zeroscope",
        "max_frames": 24,
        "fps": 8,
        "width": 576,
        "height": 320,
        "needs_portrait_rotation": True,
    },
    {
        "id": "damo-vilab/text-to-video-ms-1.7b",
        "name": "ModelScope",
        "max_frames": 16,
        "fps": 8,
        "width": 256,
        "height": 256,
        "needs_portrait_rotation": False,
    },
]


def check_installation():
    """Check if Wan2GP is installed."""
    if not WAN2GP_DIR.exists():
        return False, "Wan2GP not installed. Run: ./scripts/setup-wan2gp.sh"
    if not VENV_PYTHON.exists():
        return False, "Virtual environment not found. Run: ./scripts/setup-wan2gp.sh"
    return True, None


def get_device():
    """Detect available device."""
    try:
        import torch
        if torch.cuda.is_available():
            return "cuda"
        elif hasattr(torch.backends, 'mps') and torch.backends.mps.is_available():
            return "mps"
    except ImportError:
        pass
    return "cpu"


def generate_video(prompt: str, output_path: str, duration: float = 3.0,
                   width: int = 720, height: int = 1280, timeout: int = 1800):
    """
    Generate a video using diffusers with memory optimizations.

    Args:
        prompt: Text description of the video to generate
        output_path: Path to save the generated video
        duration: Target duration in seconds (default 3s for memory)
        width: Video width (ignored - uses model defaults for memory)
        height: Video height (ignored - uses model defaults for memory)
        timeout: Max seconds to wait (default 30 minutes)

    Returns:
        dict with success, output_path, duration, error fields
    """
    installed, error = check_installation()
    if not installed:
        return {
            "success": False,
            "error": error,
            "output_path": None,
            "duration": 0
        }

    # Escape prompt for embedding in Python code
    escaped_prompt = prompt.replace("\\", "\\\\").replace('"', '\\"').replace("'", "\\'")

    # Build the generation command with memory optimizations
    cmd = [
        str(VENV_PYTHON),
        "-c",
        f'''
import sys
import gc
import torch
import warnings
warnings.filterwarnings("ignore")

# Force garbage collection before starting
gc.collect()
if hasattr(torch, "mps"):
    torch.mps.empty_cache()

# Detect device
if torch.cuda.is_available():
    device = "cuda"
    dtype = torch.float16
elif hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
    device = "mps"
    # Use float16 on MPS for memory efficiency (works on M1+)
    dtype = torch.float16
else:
    device = "cpu"
    dtype = torch.float32

print(f"Using device: {{device}}", file=sys.stderr)

# Model configs (smaller first)
models = [
    {{
        "id": "cerspense/zeroscope_v2_576w",
        "max_frames": 24,
        "fps": 8,
        "width": 576,
        "height": 320,
    }},
    {{
        "id": "damo-vilab/text-to-video-ms-1.7b",
        "max_frames": 16,
        "fps": 8,
        "width": 256,
        "height": 256,
    }},
]

from diffusers import DiffusionPipeline, TextToVideoSDPipeline
from diffusers.utils import export_to_video

success = False
last_error = None

for model_cfg in models:
    model_id = model_cfg["id"]
    print(f"Trying model: {{model_id}}", file=sys.stderr)

    try:
        # Clear memory before loading
        gc.collect()
        if hasattr(torch, "mps"):
            torch.mps.empty_cache()

        # Load pipeline with memory optimizations
        pipe = DiffusionPipeline.from_pretrained(
            model_id,
            torch_dtype=dtype,
            low_cpu_mem_usage=True,
        )

        # Memory optimizations
        if hasattr(pipe, "vae") and pipe.vae is not None:
            pipe.vae.enable_slicing()
            if hasattr(pipe.vae, "enable_tiling"):
                pipe.vae.enable_tiling()

        # Sequential CPU offload for MPS to reduce memory
        if device == "mps":
            # MPS: load model to device but keep attention efficient
            pipe = pipe.to(device)
            if hasattr(pipe, "enable_attention_slicing"):
                pipe.enable_attention_slicing("max")
        elif device == "cuda":
            pipe.enable_model_cpu_offload()
        else:
            pipe = pipe.to(device)

        # Calculate frames (limit to save memory)
        target_duration = min({duration}, 3.0)  # Cap at 3s for memory
        num_frames = min(int(target_duration * model_cfg["fps"]), model_cfg["max_frames"])

        print(f"Generating {{num_frames}} frames...", file=sys.stderr)

        # Generate with reduced inference steps for speed
        with torch.inference_mode():
            result = pipe(
                "{escaped_prompt}",
                num_frames=num_frames,
                height=model_cfg["height"],
                width=model_cfg["width"],
                num_inference_steps=25,  # Reduced from 50 for speed
                guidance_scale=7.5,
            )

        video_frames = result.frames[0]

        # Export
        export_to_video(video_frames, "{output_path}", fps=model_cfg["fps"])

        print("SUCCESS")
        success = True
        break

    except Exception as e:
        last_error = str(e)
        print(f"Model {{model_id}} failed: {{e}}", file=sys.stderr)
        # Clean up failed pipeline
        if "pipe" in dir():
            del pipe
        gc.collect()
        if hasattr(torch, "mps"):
            torch.mps.empty_cache()
        continue

if not success:
    print(f"FAILED: All models failed. Last error: {{last_error}}", file=sys.stderr)
    sys.exit(1)
'''
    ]

    start_time = time.time()

    try:
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            cwd=str(WAN2GP_DIR)
        )

        elapsed = time.time() - start_time

        if "SUCCESS" in result.stdout:
            # Verify output exists
            if Path(output_path).exists():
                return {
                    "success": True,
                    "output_path": output_path,
                    "duration": duration,
                    "elapsed_seconds": elapsed,
                    "error": None
                }
            else:
                return {
                    "success": False,
                    "error": "Generation succeeded but output file not found",
                    "output_path": None,
                    "duration": 0
                }
        else:
            return {
                "success": False,
                "error": result.stderr or "Unknown error",
                "output_path": None,
                "duration": 0
            }

    except subprocess.TimeoutExpired:
        return {
            "success": False,
            "error": f"Generation timed out after {timeout} seconds",
            "output_path": None,
            "duration": 0
        }
    except Exception as e:
        return {
            "success": False,
            "error": str(e),
            "output_path": None,
            "duration": 0
        }


def main():
    parser = argparse.ArgumentParser(description="Generate AI video for yt-factory")
    parser.add_argument("--prompt", required=True, help="Video description")
    parser.add_argument("--output", required=True, help="Output video path")
    parser.add_argument("--duration", type=float, default=5.0, help="Duration in seconds")
    parser.add_argument("--width", type=int, default=720, help="Video width")
    parser.add_argument("--height", type=int, default=1280, help="Video height")
    parser.add_argument("--timeout", type=int, default=1800, help="Timeout in seconds")
    parser.add_argument("--json", action="store_true", help="Output result as JSON")

    args = parser.parse_args()

    result = generate_video(
        prompt=args.prompt,
        output_path=args.output,
        duration=args.duration,
        width=args.width,
        height=args.height,
        timeout=args.timeout
    )

    if args.json:
        print(json.dumps(result))
    else:
        if result["success"]:
            print(f"Video generated: {result['output_path']}")
            print(f"Duration: {result['duration']}s")
            print(f"Elapsed: {result.get('elapsed_seconds', 0):.1f}s")
        else:
            print(f"Generation failed: {result['error']}", file=sys.stderr)
            sys.exit(1)


if __name__ == "__main__":
    main()
