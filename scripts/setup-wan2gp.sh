#!/bin/bash
# Wan2GP installation script for yt-factory
# Local AI video generation with low VRAM (6GB minimum)

set -e

echo "=================================="
echo "Wan2GP Setup for yt-factory"
echo "=================================="
echo

# Configuration
WAN2GP_DIR="${HOME}/.yt-factory/wan2gp"
VENV_DIR="${WAN2GP_DIR}/venv"

# Detect platform
PLATFORM=$(uname -s)
ARCH=$(uname -m)
echo "Platform: $PLATFORM $ARCH"

# Check Python version
if ! command -v python3 &> /dev/null; then
    echo "ERROR: Python 3 is required but not installed."
    echo "Install Python 3 from https://www.python.org/downloads/"
    exit 1
fi

python_version=$(python3 --version 2>&1 | cut -d' ' -f2)
python_major=$(echo $python_version | cut -d. -f1)
python_minor=$(echo $python_version | cut -d. -f2)
echo "Python version: $python_version"

if [ "$python_major" -lt 3 ] || ([ "$python_major" -eq 3 ] && [ "$python_minor" -lt 10 ]); then
    echo "WARNING: Python 3.10+ recommended. You have $python_version"
fi

# Check git
if ! command -v git &> /dev/null; then
    echo "ERROR: git is required but not installed."
    exit 1
fi

# Create directory
echo
echo "Creating directory at ${WAN2GP_DIR}..."
mkdir -p "${WAN2GP_DIR}"
cd "${WAN2GP_DIR}"

# Create virtual environment
echo
echo "Creating Python virtual environment..."
python3 -m venv "${VENV_DIR}"
source "${VENV_DIR}/bin/activate"

# Upgrade pip
pip install --upgrade pip

# Install PyTorch based on platform
echo
echo "Installing PyTorch..."
if [ "$PLATFORM" = "Darwin" ] && [ "$ARCH" = "arm64" ]; then
    # Apple Silicon Mac - use MPS backend
    echo "Detected Apple Silicon Mac - installing PyTorch with MPS support..."
    pip install torch torchvision torchaudio
else
    # Other platforms
    pip install torch torchvision torchaudio
fi

# Install core dependencies for video generation
echo
echo "Installing video generation dependencies..."
pip install diffusers transformers accelerate safetensors
pip install opencv-python pillow imageio imageio-ffmpeg
pip install einops omegaconf

# Install onnxruntime (CPU version for Mac, works with CoreML)
if [ "$PLATFORM" = "Darwin" ]; then
    echo "Installing onnxruntime for Mac..."
    pip install onnxruntime
else
    # Try GPU version for Linux/Windows, fall back to CPU
    pip install onnxruntime-gpu 2>/dev/null || pip install onnxruntime
fi

# Optional: Clone Wan2GP for reference (but we'll use diffusers directly)
if [ ! -d "${WAN2GP_DIR}/Wan2GP" ]; then
    echo
    echo "Cloning Wan2GP repository for reference..."
    git clone https://github.com/deepbeepmeep/Wan2GP.git 2>/dev/null || echo "Could not clone Wan2GP repo (optional)"
fi

# Check GPU support
echo
echo "Checking GPU support..."
python3 << 'EOF'
import torch

print(f"PyTorch version: {torch.__version__}")

if torch.cuda.is_available():
    print(f"CUDA available: {torch.cuda.get_device_name(0)}")
    print(f"VRAM: {torch.cuda.get_device_properties(0).total_memory / 1024**3:.1f} GB")
elif hasattr(torch.backends, 'mps') and torch.backends.mps.is_available():
    print("Apple Metal (MPS) available")
    print("Note: 8GB unified memory is minimum, 16GB+ recommended")
else:
    print("WARNING: No GPU acceleration available. Generation will be very slow.")

print()
print("Memory check:")
import psutil
mem = psutil.virtual_memory()
print(f"  Total: {mem.total / 1024**3:.1f} GB")
print(f"  Available: {mem.available / 1024**3:.1f} GB")

if mem.total < 8 * 1024**3:
    print("  WARNING: Less than 8GB RAM detected. Video generation may fail.")
EOF

# Download model (this will happen on first run)
echo
echo "=================================="
echo "Setup complete!"
echo "=================================="
echo
echo "Wan2GP is installed at: ${WAN2GP_DIR}/Wan2GP"
echo "Virtual environment at: ${VENV_DIR}"
echo
echo "The AI model weights will download on first generation (~6GB)."
echo "Make sure you have at least 10GB free disk space."
echo
echo "To test manually:"
echo "  source ${VENV_DIR}/bin/activate"
echo "  cd ${WAN2GP_DIR}/Wan2GP"
echo "  python generate.py --prompt 'a beautiful sunset' --output test.mp4"
