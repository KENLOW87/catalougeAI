#!/usr/bin/env python3
"""
ML-based background removal for product photos.
Uses rembg (U2Net/RMBG) instead of pixel-based blob detection.

Usage:
  python remove_bg.py <image_path> [--output <path>] [--model u2net]
  python remove_bg.py --batch <dir> [--output-dir <dir>]

Output: Transparent PNG with clean product cutout.
"""
import sys
import json
import argparse
import os
from pathlib import Path


def remove_background(input_path, output_path=None, model="u2net"):
    """Remove background from a single image using rembg, then trim transparent edges."""
    try:
        from rembg import remove
        from PIL import Image
        import io

        img = Image.open(input_path)
        # rembg remove() returns PIL Image with alpha channel
        result = remove(img, alpha_matting=True,
                       alpha_matting_foreground_threshold=240,
                       alpha_matting_background_threshold=10,
                       alpha_matting_erode_size=10)

        # Trim transparent edges so the product fills the image bounds
        if result.mode == "RGBA":
            alpha = result.getchannel("A")
            bbox = alpha.getbbox()
            if bbox:
                # Add small padding (2%) around the product
                pad_x = max(4, int((bbox[2] - bbox[0]) * 0.02))
                pad_y = max(4, int((bbox[3] - bbox[1]) * 0.02))
                crop_box = (
                    max(0, bbox[0] - pad_x),
                    max(0, bbox[1] - pad_y),
                    min(result.width, bbox[2] + pad_x),
                    min(result.height, bbox[3] + pad_y),
                )
                result = result.crop(crop_box)

        if output_path is None:
            base = os.path.splitext(input_path)[0]
            output_path = f"{base}_nobg.png"

        result.save(output_path, "PNG")

        return {
            "input": input_path,
            "output": output_path,
            "input_size": [img.width, img.height],
            "output_size": [result.width, result.height],
            "has_alpha": result.mode == "RGBA",
            "success": True,
        }
    except Exception as e:
        return {"input": input_path, "error": str(e), "success": False}


def remove_background_batch(input_dir, output_dir=None, model="u2net"):
    """Remove background from all images in a directory."""
    if output_dir is None:
        output_dir = os.path.join(input_dir, "nobg")
    os.makedirs(output_dir, exist_ok=True)

    results = []
    extensions = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tiff"}

    for f in sorted(os.listdir(input_dir)):
        ext = os.path.splitext(f)[1].lower()
        if ext not in extensions:
            continue
        input_path = os.path.join(input_dir, f)
        output_path = os.path.join(output_dir, os.path.splitext(f)[0] + "_nobg.png")
        result = remove_background(input_path, output_path, model)
        results.append(result)

    return results


def remove_background_bytes(input_bytes):
    """Remove background from raw image bytes. Returns PNG bytes."""
    try:
        from rembg import remove
        from PIL import Image
        import io

        img = Image.open(io.BytesIO(input_bytes))
        result = remove(img, alpha_matting=True,
                       alpha_matting_foreground_threshold=240,
                       alpha_matting_background_threshold=10,
                       alpha_matting_erode_size=10)

        buf = io.BytesIO()
        result.save(buf, "PNG")
        return buf.getvalue()
    except Exception as e:
        raise RuntimeError(f"Background removal failed: {e}")


def main():
    parser = argparse.ArgumentParser(description="ML background removal for product photos")
    parser.add_argument("input", nargs="?", help="Input image path")
    parser.add_argument("--output", "-o", default=None, help="Output path")
    parser.add_argument("--batch", default=None, help="Process all images in directory")
    parser.add_argument("--output-dir", default=None, help="Output directory for batch")
    parser.add_argument("--model", default="u2net", help="Model: u2net, u2netp, isnet-general-use")
    args = parser.parse_args()

    if args.batch:
        results = remove_background_batch(args.batch, args.output_dir, args.model)
        print(json.dumps(results, indent=2))
    elif args.input:
        result = remove_background(args.input, args.output, args.model)
        print(json.dumps(result, indent=2))
    else:
        parser.print_help()
        sys.exit(1)


if __name__ == "__main__":
    main()
