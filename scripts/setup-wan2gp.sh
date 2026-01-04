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

# Check Python version
if ! command -v python3 &> /dev/null; then
    echo "ERROR: Python 3 is required but not installed."
    echo "Install Python 3 from https://www.python.org/downloads/"
    exit 1
fi

python_version=$(python3 --version 2>&1 | cut -d' ' -f2)
echo "Python version: $python_version"

# Check git
if ! command -v git &> /dev/null; then
    echo "ERROR: git is required but not installed."
    exit 1
fi

# Create directory
echo
echo "Creating Wan2GP directory at ${WAN2GP_DIR}..."
mkdir -p "${WAN2GP_DIR}"
cd "${WAN2GP_DIR}"

# Clone repository if not exists
if [ ! -d "${WAN2GP_DIR}/Wan2GP" ]; then
    echo "Cloning Wan2GP repository..."
    git clone https://github.com/deepbeepmeep/Wan2GP.git
else
    echo "Wan2GP already cloned, pulling latest..."
    cd Wan2GP && git pull && cd ..
fi

# Create virtual environment
echo
echo "Creating Python virtual environment..."
python3 -m venv "${VENV_DIR}"
source "${VENV_DIR}/bin/activate"

# Install dependencies
echo
echo "Installing dependencies..."
cd Wan2GP

# Install PyTorch with MPS support for Mac
echo "Installing PyTorch..."
pip install --upgrade pip
pip install torch torchvision torchaudio

# Install other requirements
if [ -f "requirements.txt" ]; then
    pip install -r requirements.txt
fi

# Install additional deps that might be missing
pip install diffusers transformers accelerate safetensors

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
