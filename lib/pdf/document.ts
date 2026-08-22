'use client';

import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import type { PageInfo } from '@/lib/types';

/**
 * pdf.js touches browser globals (DOMMatrix, canvas) the moment it is
 * evaluated, so it is imported lazily rather than at module scope — otherwise
 * Next.js's prerender pass crashes on it.
 */
let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

export function getPdfjs(): Promise<typeof import('pdfjs-dist')> {
  pdfjsPromise ??= import('pdfjs-dist').then((pdfjs) => {
    // Copied into public/ by scripts/postinstall.mjs.
    pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
    return pdfjs;
  });
  return pdfjsPromise;
}

export async function loadDocument(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const pdfjs = await getPdfjs();
  // pdf.js transfers and detaches the buffer, so hand it a private copy.
  return pdfjs.getDocument({ data: data.slice(0) }).promise;
}

/**
 * Page geometry in the "display box": CSS pixels at scale 1, with rotation
 * already applied. All field coordinates are fractions of this box.
 */
export async function getPageInfo(doc: PDFDocumentProxy, index: number): Promise<PageInfo> {
  const page = await doc.getPage(index + 1);
  const viewport = page.getViewport({ scale: 1 });
  return {
    index,
    width: viewport.width,
    height: viewport.height,
    rotation: page.rotate,
  };
}

export async function getAllPageInfo(doc: PDFDocumentProxy): Promise<PageInfo[]> {
  const pages: PageInfo[] = [];
  for (let i = 0; i < doc.numPages; i++) pages.push(await getPageInfo(doc, i));
  return pages;
}

/**
 * Starts a render and hands back the pdf.js task so the caller can cancel it.
 * Cancellation matters: flipping pages quickly otherwise leaves a slower,
 * earlier render to finish last and paint the wrong page onto the canvas.
 */
export function renderPageToCanvas(
  page: PDFPageProxy,
  canvas: HTMLCanvasElement,
  cssWidth: number,
): RenderTask {
  const base = page.getViewport({ scale: 1 });
  const cssScale = cssWidth / base.width;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  // Render at device resolution and scale back down with CSS, so the page stays
  // crisp on retina displays.
  const viewport = page.getViewport({ scale: cssScale * dpr });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${Math.round(base.width * cssScale)}px`;
  canvas.style.height = `${Math.round(base.height * cssScale)}px`;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');

  return page.render({ canvas, canvasContext: ctx, viewport });
}

/** Renders a page off-screen to a PNG data URL, for sending to the detector. */
export async function renderPageToPng(
  page: PDFPageProxy,
  maxEdge = 1568,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(maxEdge / Math.max(base.width, base.height), 3);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvas, canvasContext: ctx, viewport }).promise;

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height,
  };
}
