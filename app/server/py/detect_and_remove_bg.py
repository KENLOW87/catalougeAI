#!/usr/bin/env python3
"""
Product detection + clean background removal using BiRefNet.

Flow: PDF page image → detect product regions → extract FULL product → 
     BiRefNet removes background → clean transparent PNG

No hardcoded crop boxes needed. The ML model isolates the product naturally.

Usage:
  python detect_and_remove_bg.py <image_path> [--output-dir ./out]
  python detect_and_remove_bg.py --pdf <pdf_path> --page <N> [--output-dir ./out]
"""
import sys
import json
import argparse
import os
from pathlib import Path

# Global model cache
_birefnet_model = None
_birefnet_preprocess = None


def load_birefnet():
    """Load BiRefNet model (MIT license, free commercial use)."""
    global _birefnet_model, _birefnet_preprocess
    if _birefnet_model is not None:
        return _birefnet_model, _birefnet_preprocess

    import torch
    from torchvision import transforms
    from transformers import AutoModelForImageSegmentation

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = AutoModelForImageSegmentation.from_pretrained(
        "ZhengPeng7/BiRefNet", trust_remote_code=True
    ).to(device).eval()

    # Force float32 on CPU — model weights may be stored as half
    if device == "cpu":
        model = model.float()
    else:
        model = model.half()

    preprocess = transforms.Compose([
        transforms.Resize((1024, 1024)),
        transforms.ToTensor(),
        transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225]),
    ])

    _birefnet_model = model
    _birefnet_preprocess = preprocess
    return model, preprocess


def remove_bg_fast(image_pil):
    """Remove background using rembg (ONNX, fast on CPU)."""
    from rembg import remove
    result = remove(image_pil, alpha_matting=True,
                   alpha_matting_foreground_threshold=240,
                   alpha_matting_background_threshold=10,
                   alpha_matting_erode_size=10)
    return result


def process_single_image(image_path, output_dir=None):
    """Process a single product image: remove background."""
    from PIL import Image

    if output_dir:
        os.makedirs(output_dir, exist_ok=True)

    img = Image.open(image_path)
    result = remove_bg_fast(img)

    if output_dir:
        out_name = os.path.splitext(os.path.basename(image_path))[0] + "_transparent.png"
        out_path = os.path.join(output_dir, out_name)
    else:
        out_path = os.path.splitext(image_path)[0] + "_transparent.png"

    result.save(out_path, "PNG")

    return {
        "input": image_path,
        "output": out_path,
        "input_size": [img.width, img.height],
        "output_size": [result.width, result.height],
        "success": True,
    }


def process_pdf_page(pdf_path, page_num=0, dpi=300, output_dir=None):
    """
    Render a PDF page, detect product images, extract and remove background.
    Returns list of extracted products with transparent PNGs.
    """
    import pypdfium2 as pdfium
    from PIL import Image
    import numpy as np

    if output_dir:
        os.makedirs(output_dir, exist_ok=True)
    else:
        output_dir = "."

    doc = pdfium.PdfDocument(pdf_path)
    if page_num >= len(doc):
        return {"error": f"Page {page_num} not found (PDF has {len(doc)} pages)"}

    page = doc[page_num]
    scale = dpi / 72
    bitmap = page.render(scale=scale)
    page_image = bitmap.to_pil()

    # Save full page render
    page_path = os.path.join(output_dir, f"page_{page_num}_full.png")
    page_image.save(page_path, "PNG")

    # Extract native embedded images at original resolution
    products = []
    for obj_idx, obj in enumerate(page.get_objects()):
        if obj.type != pdfium.raw.FPDF_PAGEOBJ_IMAGE:
            continue
        try:
            bmp = obj.get_bitmap()
            pil_img = bmp.to_pil()

            # Skip tiny images (icons, decorations) — only keep product-sized
            if pil_img.width < 100 or pil_img.height < 100:
                continue
            # Skip very small area images (badges, logos)
            area = pil_img.width * pil_img.height
            if area < 20000:
                continue

            # Get position on page
            bounds = obj.get_bounds()

            # Remove background with BiRefNet
            transparent = remove_bg_fast(pil_img)

            # Save
            out_name = f"page_{page_num}_product_{len(products)}.png"
            out_path = os.path.join(output_dir, out_name)
            transparent.save(out_path, "PNG")

            # Also save original for comparison
            orig_name = f"page_{page_num}_product_{len(products)}_original.png"
            orig_path = os.path.join(output_dir, orig_name)
            pil_img.save(orig_path, "PNG")

            products.append({
                "index": obj_idx,
                "original": orig_path,
                "transparent": out_path,
                "size": [pil_img.width, pil_img.height],
                "position": {
                    "left": bounds[0],
                    "bottom": bounds[1],
                    "right": bounds[2],
                    "top": bounds[3],
                },
                "success": True,
            })
        except Exception as e:
            products.append({
                "index": obj_idx,
                "error": str(e),
                "success": False,
            })

    return {
        "pdf": pdf_path,
        "page": page_num,
        "dpi": dpi,
        "full_page": page_path,
        "products": products,
        "product_count": len([p for p in products if p.get("success")]),
    }


def main():
    parser = argparse.ArgumentParser(description="Detect products and remove background (BiRefNet)")
    parser.add_argument("input", nargs="?", help="Input image path")
    parser.add_argument("--pdf", default=None, help="PDF file path")
    parser.add_argument("--page", type=int, default=0, help="PDF page number (0-indexed)")
    parser.add_argument("--dpi", type=int, default=300, help="PDF render DPI")
    parser.add_argument("--output-dir", "-o", default=None, help="Output directory")
    args = parser.parse_args()

    if args.pdf:
        result = process_pdf_page(args.pdf, args.page, args.dpi, args.output_dir)
    elif args.input:
        result = process_single_image(args.input, args.output_dir)
    else:
        parser.print_help()
        sys.exit(1)

    print(json.dumps(result, indent=2, default=str))


if __name__ == "__main__":
    main()
