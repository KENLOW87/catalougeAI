#!/usr/bin/env python3
"""
Layout detection bridge for Node.js.
Uses Surya OCR for layout analysis and Kreuzberg for text extraction.

Usage:
  python extract_layout.py <pdf_path> [--page N] [--dpi 250] [--output-dir ./out]

Output: JSON to stdout with detected regions, text blocks, and image bounding boxes.
"""
import sys
import json
import argparse
import os
from pathlib import Path

def extract_with_kreuzberg(pdf_path, page_num=None):
    """Extract text with positions using Kreuzberg."""
    import asyncio
    from kreuzberg import extract_file

    async def _extract():
        result = await extract_file(pdf_path)
        return result

    result = asyncio.run(_extract())
    return {
        "text": result.content,
        "mime": result.mime_type,
    }


def extract_layout_surya(pdf_path, page_num=None, dpi=250):
    """Detect layout regions using Surya."""
    try:
        from surya.detection import DetectionPredictor
        from surya.recognition import RecognitionPredictor
        import pypdfium2 as pdfium
        from PIL import Image

        # Render PDF pages to images
        doc = pdfium.PdfDocument(pdf_path)
        pages_to_process = [page_num] if page_num is not None else range(len(doc))

        det_predictor = DetectionPredictor()
        rec_predictor = RecognitionPredictor()

        results = []

        for pg in pages_to_process:
            if pg >= len(doc):
                continue
            page = doc[pg]
            # Render at specified DPI
            scale = dpi / 72
            bitmap = page.render(scale=scale)
            pil_image = bitmap.to_pil()

            # Run detection
            det_results = det_predictor([pil_image])
            
            page_result = {
                "page": pg,
                "width": pil_image.width,
                "height": pil_image.height,
                "dpi": dpi,
                "regions": []
            }

            if det_results and len(det_results) > 0:
                for det in det_results[0].bboxes:
                    page_result["regions"].append({
                        "bbox": det.bbox,
                        "confidence": float(det.confidence) if hasattr(det, 'confidence') else 1.0,
                        "label": det.label if hasattr(det, 'label') else "text",
                        "polygon": det.polygon if hasattr(det, 'polygon') else None,
                    })

            results.append(page_result)

        return results

    except ImportError as e:
        return {"error": f"Surya not fully installed: {e}", "fallback": True}
    except Exception as e:
        return {"error": str(e), "fallback": True}


def extract_text_kreuzberg(pdf_path):
    """Extract clean text using Kreuzberg (better than Tesseract for most PDFs)."""
    try:
        result = extract_with_kreuzberg(pdf_path)
        text = result.get("text", "")

        # If no text extracted (image-based PDF), retry with OCR enabled
        if not text.strip():
            import asyncio
            from kreuzberg import extract_file, ExtractionConfig, OcrConfig

            async def _extract_ocr():
                config = ExtractionConfig(
                    ocr=OcrConfig(enabled=True, backend="tesseract"),
                )
                return await extract_file(pdf_path, config=config)

            ocr_result = asyncio.run(_extract_ocr())
            return {"text": ocr_result.content, "source": "kreuzberg-ocr"}

        return {"text": text, "source": "kreuzberg"}
    except Exception as e:
        return {"error": str(e), "text": "", "source": "kreuzberg-failed"}


def main():
    parser = argparse.ArgumentParser(description="PDF layout & text extraction bridge")
    parser.add_argument("pdf_path", help="Path to PDF file")
    parser.add_argument("--page", type=int, default=None, help="Specific page (0-indexed)")
    parser.add_argument("--dpi", type=int, default=250, help="Render DPI")
    parser.add_argument("--output-dir", default=None, help="Save results to directory")
    parser.add_argument("--mode", choices=["layout", "text", "both"], default="both",
                       help="What to extract")
    args = parser.parse_args()

    if not os.path.exists(args.pdf_path):
        print(json.dumps({"error": f"File not found: {args.pdf_path}"}))
        sys.exit(1)

    result = {"pdf": args.pdf_path, "mode": args.mode}

    if args.mode in ("text", "both"):
        result["text_extraction"] = extract_text_kreuzberg(args.pdf_path)

    if args.mode in ("layout", "both"):
        result["layout"] = extract_layout_surya(args.pdf_path, args.page, args.dpi)

    if args.output_dir:
        os.makedirs(args.output_dir, exist_ok=True)
        out_path = os.path.join(args.output_dir, "extraction_result.json")
        with open(out_path, "w") as f:
            json.dump(result, f, indent=2, default=str)
        result["saved_to"] = out_path

    print(json.dumps(result, indent=2, default=str))


if __name__ == "__main__":
    main()
