"""Makes an ONNX file of an upscaling model saved as .pth, .pt or .safetensors: python to-onnx.py <model> [<model> ...]

The .onnx file is put beside the model. Needs torch and spandrel, both of which the Python of ComfyUI has, and onnx.
"""
import sys
from pathlib import Path

import torch
from spandrel import ImageModelDescriptor, ModelLoader

for name in sys.argv[1:]:
    path = Path(name)
    model = ModelLoader(device="cpu").load_from_file(path)
    if not isinstance(model, ImageModelDescriptor) or model.input_channels != 3 or model.output_channels != 3:
        print(f"{path.name}: takes something other than a picture in RGB")
        continue
    out = path.with_suffix(".onnx")
    size = 256
    with torch.no_grad():
        torch.onnx.export(model.model.eval().float(), (torch.rand(1, 3, size, size),), str(out), input_names=["input"], output_names=["output"], opset_version=17, dynamo=False)
    print(f"{path.name}: {model.architecture.name}, {model.scale}x, {out.stat().st_size / 1e6:.0f} MB, as {out.name}")
