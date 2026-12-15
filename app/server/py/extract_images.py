#!/usr/bin/env python3
"""
Semantic image extraction bridge for Node.js.
Extracts product images from PDF pages with intelligent cropping.

Usage:
  python extract_images.py <pdf_path> [--page N] [--dpi 300] [--output-dir ./crops]

Output: JSON with extracted image paths and bounding boxes.
"""
import sys
import json
import argparse
import os
from pathlib import Path


def extract_native_images(pdf_path, page_num=None):
    """Extract natively embedded images from PDF (original resolution)."""
    try:
        import pypdfium2 as pdfium
        from PIL import Image
        import io

        doc = pdfium.PdfDocument(pdf_path)
        pages = [page_num] if page_num is not None else range(len(doc))
        results = []

        for pg in pages:
            if pg >= len(doc):
                continue
            page = doc[pg]
            page_images = []

            for obj_idx, obj in enumerate(page.get_objects()):
                if obj.type == pdfium.raw.FPDF_PAGEOBJ_IMAGE:
                    try:
                        bitmap = obj.get_bitmap()
                        pil_img = bitmap.to_pil()

                        # Get position on page
                        pos = obj.get_bounds()

                        page_images.append({
                            "index": obj_idx,
                            "width": pil_img.width,
                            "height": pil_img.height,
                            "position": {
                                "left": pos[0],
                                "bottom": pos[1],
                                "right": pos[2],
                                "top": pos[3],
                            },
                            "area_px": pil_img.width * pil_img.height,
                        })
                    except Exception as e:
                        page_images.append({
                            "index": obj_idx,
                            "error": str(e),
                        })

            results.append({
                "page": pg,
                "images": page_images,
                "count": len(page_images),
            })

        return results

    except Exception as e:
        return {"error": str(e)}


def extract_and_crop_images(pdf_path, page_num=None, dpi=300, output_dir=None):
    """Render page at high DPI and extract images with smart cropping."""
    try:
        import pypdfium2 as pdfium
        from PIL import Image
        import numpy as np

        doc = pdfium.PdfDocument(pdf_path)
        pages = [page_num] if page_num is not None else range(len(doc))
        results = []

        for pg in pages:
            if pg >= len(doc):
                continue
            page = doc[pg]
            scale = dpi / 72
            bitmap = page.render(scale=scale)
            pil_image = bitmap.to_pil()
            img_array = np.array(pil_image)

            page_result = {
                "page": pg,
                "width": pil_image.width,
                "height": pil_image.height,
                "dpi": dpi,
            }

            # Get native images with their positions
            native = extract_native_images(pdf_path, pg)
            if isinstance(native, list) and len(native) > 0:
                page_result["native_images"] = native[0]["images"]
                page_result["native_count"] = native[0]["count"]

            # Save full page render if output dir specified
            if output_dir:
                os.makedirs(output_dir, exist_ok=True)
                page_path = os.path.join(output_dir, f"page_{pg}_full.png")
                pil_image.save(page_path, "PNG")
                page_result["full_page_path"] = page_path

                # Save each native image crop
                for i, img_info in enumerate(page_result.get("native_images", [])):
                    if "error" in img_info:
                        continue
                    try:
                        pos = img_info["position"]
                        # Convert PDF coordinates to pixel coordinates
                        page_height_pts = page.get_height()
                        x0 = int(pos["left"] * scale)
                        y0 = int((page_height_pts - pos["top"]) * scale)
                        x1 = int(pos["right"] * scale)
                        y1 = int((page_height_pts - pos["bottom"]) * scale)

                        # Clamp
                        x0, y0 = max(0, x0), max(0, y0)
                        x1, y1 = min(pil_image.width, x1), min(pil_image.height, y1)

                        if x1 > x0 + 10 and y1 > y0 + 10:
                            crop_img = pil_image.crop((x0, y0, x1, y1))
                            crop_path = os.path.join(output_dir, f"page_{pg}_img_{i}.png")
                            crop_img.save(crop_path, "PNG")
                            img_info["crop_path"] = crop_path
                            img_info["crop_bbox_px"] = [x0, y0, x1, y1]
                    except Exception as e:
                        img_info["crop_error"] = str(e)

            results.append(page_result)

        return results

    except Exception as e:
        return {"error": str(e)}


def main():
    parser = argparse.ArgumentParser(description="PDF image extraction bridge")
    parser.add_argument("pdf_path", help="Path to PDF file")
    parser.add_argument("--page", type=int, default=None, help="Specific page (0-indexed)")
    parser.add_argument("--dpi", type=int, default=300, help="Render DPI for crops")
    parser.add_argument("--output-dir", default=None, help="Save crops to directory")
    args = parser.parse_args()

    if not os.path.exists(args.pdf_path):
        print(json.dumps({"error": f"File not found: {args.pdf_path}"}))
        sys.exit(1)

    result = extract_and_crop_images(
        args.pdf_path,
        page_num=args.page,
        dpi=args.dpi,
        output_dir=args.output_dir,
    )

    print(json.dumps(result, indent=2, default=str))


if __name__ == "__main__":
    main()
