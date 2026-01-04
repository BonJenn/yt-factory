#!/usr/bin/env python3
"""
Video generation wrapper for yt-factory.

Uses Wan2GP for low-VRAM video generation on Mac M1/M2/M3.
Falls back gracefully if generation fails.

Usage:
    python generate-video.py --prompt "a tardigrade in space" --output out.mp4 --duration 5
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


def generate_video(prompt: str, output_path: str, duration: float = 5.0,
                   width: int = 720, height: int = 1280, timeout: int = 1800):
    """
    Generate a video using Wan2GP.

    Args:
        prompt: Text description of the video to generate
        output_path: Path to save the generated video
        duration: Target duration in seconds (default 5s)
        width: Video width (default 720 for portrait)
        height: Video height (default 1280 for portrait/Shorts)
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

    # Build the generation command
    # Note: Adjust this based on actual Wan2GP CLI interface
    cmd = [
        str(VENV_PYTHON),
        "-c",
        f"""
import sys
sys.path.insert(0, '{WAN2GP_DIR}')

import torch
from diffusers import DiffusionPipeline
import warnings
warnings.filterwarnings("ignore")

# Detect device
if torch.cuda.is_available():
    device = "cuda"
    dtype = torch.float16
elif hasattr(torch.backends, 'mps') and torch.backends.mps.is_available():
    device = "mps"
    dtype = torch.float32  # MPS doesn't support all float16 ops
else:
    device = "cpu"
    dtype = torch.float32

print(f"Using device: {{device}}", file=sys.stderr)

try:
    # Try to load Wan2GP pipeline
    # This is a simplified example - actual Wan2GP may have different API
    from wan2gp import generate

    generate(
        prompt="{prompt}",
        output_path="{output_path}",
        duration={duration},
        width={width},
        height={height},
        device=device
    )
    print("SUCCESS")
except ImportError:
    # Fallback to diffusers text-to-video if available
    try:
        from diffusers import TextToVideoSDPipeline

        pipe = TextToVideoSDPipeline.from_pretrained(
            "damo-vilab/text-to-video-ms-1.7b",
            torch_dtype=dtype
        ).to(device)

        # Generate frames
        video_frames = pipe(
            "{prompt}",
            num_frames=int({duration} * 8),  # 8 FPS
            height={height},
            width={width}
        ).frames[0]

        # Export to video file
        from diffusers.utils import export_to_video
        export_to_video(video_frames, "{output_path}", fps=8)
        print("SUCCESS")
    except Exception as e:
        print(f"FAILED: {{e}}", file=sys.stderr)
        sys.exit(1)
except Exception as e:
    print(f"FAILED: {{e}}", file=sys.stderr)
    sys.exit(1)
"""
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
