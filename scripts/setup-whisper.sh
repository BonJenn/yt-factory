#!/bin/bash
# Whisper installation script for yt-factory
# Enables precise word-level caption timing

set -e

echo "=================================="
echo "Whisper Setup for yt-factory"
echo "=================================="
echo

# Check Python version
if ! command -v python3 &> /dev/null; then
    echo "ERROR: Python 3 is required but not installed."
    echo "Install Python 3 from https://www.python.org/downloads/"
    exit 1
fi

python_version=$(python3 --version 2>&1 | cut -d' ' -f2)
echo "Python version: $python_version"

# Check pip
if ! command -v pip3 &> /dev/null; then
    echo "ERROR: pip3 is required but not installed."
    exit 1
fi

echo
echo "Installing OpenAI Whisper..."
pip3 install --upgrade openai-whisper

# Verify installation
echo
echo "Verifying installation..."
if python3 -c "import whisper; print(f'Whisper version: {whisper.__version__}')" 2>/dev/null; then
    echo "Whisper installed successfully!"
else
    echo "ERROR: Whisper installation failed."
    exit 1
fi

# Check for GPU support
echo
echo "Checking GPU support..."
python3 << 'EOF'
import torch

if torch.cuda.is_available():
    print(f"  CUDA available: {torch.cuda.get_device_name(0)}")
    device = "cuda"
elif hasattr(torch.backends, 'mps') and torch.backends.mps.is_available():
    print("  Apple Metal (MPS) available")
    device = "mps"
else:
    print("  CPU only (slower, but works)")
    device = "cpu"

print(f"  Will use: {device}")
EOF

# Recommend model based on memory
echo
echo "Downloading recommended model..."

# Check available memory
python3 << 'EOF'
import psutil
import whisper

mem_gb = psutil.virtual_memory().total / (1024**3)
print(f"System memory: {mem_gb:.1f} GB")

if mem_gb < 8:
    model = "tiny"
    print("Recommended model: tiny (low memory)")
elif mem_gb < 16:
    model = "base"
    print("Recommended model: base (balanced)")
else:
    model = "small"
    print("Recommended model: small (higher accuracy)")

print(f"\nDownloading {model} model...")
whisper.load_model(model)
print(f"Model '{model}' downloaded successfully!")
EOF

echo
echo "=================================="
echo "Setup complete!"
echo "=================================="
echo
echo "Whisper is now ready for word-level caption timing."
echo "Run 'yt-factory run' to generate videos with precise captions."
