'use client';

import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Field } from '@/lib/types';
import { newId } from '@/lib/id';
import { hasRtl } from '@/lib/bidi';

interface WidgetAnnotation {
  subtype?: string;
  fieldType?: string;
  fieldName?: string;
  alternativeText?: string;
  fieldValue?: unknown;
  checkBox?: boolean;
  radioButton?: boolean;
  readOnly?: boolean;
  rect: [number, number, number, number];
}

/**
 * Reads a PDF's existing AcroForm widgets. This is the deterministic happy
 * path: when the document already declares its fields, no heuristics or model
 * calls are needed and the geometry is exact.
 */
export async function detectAcroFormFields(doc: PDFDocumentProxy): Promise<Field[]> {
  const fields: Field[] = [];

  for (let i = 0; i < doc.numPages; i++) {
    const page = await doc.getPage(i + 1);
    const viewport = page.getViewport({ scale: 1 });
    const annotations = (await page.getAnnotations()) as unknown as WidgetAnnotation[];

    for (const annot of annotations) {
      if (annot.subtype !== 'Widget') continue;
      if (annot.readOnly) continue;

      const isCheckbox = annot.checkBox || annot.radioButton || annot.fieldType === 'Btn';
      if (annot.fieldType !== 'Tx' && !isCheckbox) continue;

      // Annotation rects are in PDF user space; map both corners into the same
      // display box the fields are normalised against.
      const [a, b] = [
        viewport.convertToViewportPoint(annot.rect[0], annot.rect[1]),
        viewport.convertToViewportPoint(annot.rect[2], annot.rect[3]),
      ];
      const left = Math.min(a[0], b[0]);
      const top = Math.min(a[1], b[1]);
      const width = Math.abs(b[0] - a[0]);
      const height = Math.abs(b[1] - a[1]);
      if (width < 4 || height < 4) continue;

      const label = annot.alternativeText || annot.fieldName;

      fields.push({
        id: newId(),
        page: i,
        kind: isCheckbox ? 'checkbox' : 'text',
        x: left / viewport.width,
        y: top / viewport.height,
        w: width / viewport.width,
        h: height / viewport.height,
        label,
        value: typeof annot.fieldValue === 'string' ? annot.fieldValue : '',
        checked: annot.fieldValue === 'Off' ? false : Boolean(annot.fieldValue) && isCheckbox,
        source: 'acroform',
        confidence: 1,
        acroName: annot.fieldName,
        rtl: label ? hasRtl(label) : undefined,
      });
    }
  }

  return fields;
}
