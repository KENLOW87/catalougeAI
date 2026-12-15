// Node.js bridge to Python-based PDF extraction and image processing tools.
//
// Surya (layout detection), Kreuzberg (text extraction), and rembg (background
// removal) produce better results than the pure-JS pipeline. This module wraps
// them as optional enhancers — the existing readers still run first; these kick
// in when detectTemplate() returns null or when product photos need cleanup.

import { execFile } from 'child_process'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { existsSync } from 'fs'
import { writeFile, readFile, mkdir } from 'fs/promises'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PY_DIR = join(__dirname, 'py')

// Try .venv first (project venv), then system python
const VENV_PYTHON = join(__dirname, '..', '..', '.venv', 'Scripts', 'python.exe')
const PYTHON = existsSync(VENV_PYTHON) ? VENV_PYTHON : 'python'

function runPython(script, args, { timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const proc = execFile(PYTHON, [join(PY_DIR, script), ...args], {
      timeout,
      maxBuffer: 50 * 1024 * 1024,  // 50MB for large JSON outputs
    }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(`Python bridge error: ${err.message}\nstderr: ${stderr}`))
        return
      }
      try {
        resolve(JSON.parse(stdout))
      } catch (e) {
        reject(new Error(`Invalid JSON from Python: ${stdout.slice(0, 500)}`))
      }
    })
  })
}

/**
 * Extract layout regions using Surya + text using Kreuzberg.
 * @param {string} pdfPath - absolute path to PDF file
 * @param {object} opts
 * @param {number} [opts.page] - specific page (0-indexed), or all pages
 * @param {number} [opts.dpi=250] - render DPI
 * @param {'layout'|'text'|'both'} [opts.mode='both']
 * @returns {Promise<object>} extraction result with layout regions and text
 */
export async function extractLayout(pdfPath, { page, dpi = 250, mode = 'both' } = {}) {
  const args = [pdfPath, '--dpi', String(dpi), '--mode', mode]
  if (page !== undefined) args.push('--page', String(page))
  return runPython('extract_layout.py', args, { timeout: 180_000 })
}

/**
 * Extract and crop product images from PDF pages.
 * @param {string} pdfPath - absolute path to PDF file
 * @param {object} opts
 * @param {number} [opts.page] - specific page (0-indexed)
 * @param {number} [opts.dpi=300] - crop DPI
 * @param {string} [opts.outputDir] - directory to save crops
 * @returns {Promise<object>} extracted images with bounding boxes
 */
export async function extractImages(pdfPath, { page, dpi = 300, outputDir } = {}) {
  const args = [pdfPath, '--dpi', String(dpi)]
  if (page !== undefined) args.push('--page', String(page))
  if (outputDir) args.push('--output-dir', outputDir)
  return runPython('extract_images.py', args, { timeout: 180_000 })
}

/**
 * Check if the Python bridge is available.
 */
export async function checkBridge() {
  try {
    return new Promise((resolve) => {
      execFile(PYTHON, ['-c', 'import rembg; print("ok")'], { timeout: 15_000 },
        (err, stdout) => {
          resolve({
            available: !err && stdout.trim() === 'ok',
            error: err?.message,
            python: PYTHON,
            rembg: !err,
          })
        })
    })
  } catch {
    return { available: false, error: 'Python not found', python: PYTHON }
  }
}

/**
 * Remove background from a product photo using rembg (ML-based).
 * @param {string} imagePath - path to source image
 * @param {string} [outputPath] - path for output (default: adds _nobg suffix)
 * @returns {Promise<{input, output, success, error?}>}
 */
export async function removeBackground(imagePath, outputPath) {
  const args = [imagePath]
  if (outputPath) args.push('--output', outputPath)
  return runPython('remove_bg.py', args, { timeout: 60_000 })
}

/**
 * Remove background from a base64-encoded image.
 * Saves to a temp file, processes, returns base64 result.
 * @param {string} base64Data - base64-encoded image (without data: prefix)
 * @param {string} tmpDir - directory for temp files
 * @returns {Promise<string>} base64-encoded transparent PNG
 */
export async function removeBackgroundBase64(base64Data, tmpDir) {
  await mkdir(tmpDir, { recursive: true })
  const inputPath = join(tmpDir, `rembg_in_${Date.now()}.png`)
  const outputPath = join(tmpDir, `rembg_out_${Date.now()}.png`)
  await writeFile(inputPath, Buffer.from(base64Data, 'base64'))
  const result = await removeBackground(inputPath, outputPath)
  if (!result.success) throw new Error(result.error || 'Background removal failed')
  const outputBuf = await readFile(outputPath)
  return outputBuf.toString('base64')
}

/**
 * Remove backgrounds from all images in a directory.
 */
export async function removeBackgroundBatch(inputDir, outputDir) {
  const args = ['--batch', inputDir]
  if (outputDir) args.push('--output-dir', outputDir)
  return runPython('remove_bg.py', args, { timeout: 300_000 })
}
