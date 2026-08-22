export type FieldKind = 'text' | 'checkbox';

export type FieldSource = 'acroform' | 'text' | 'llm' | 'manual';

/**
 * A single fillable input placed over a page.
 *
 * Geometry is normalised to the page's unrotated-display box: `x`/`y` are the
 * top-left corner as a fraction of page width/height, so a field survives zoom
 * changes and re-renders without recomputation.
 */
export interface Field {
  id: string;
  page: number;
  kind: FieldKind;
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
  value: string;
  checked: boolean;
  source: FieldSource;
  confidence?: number;
  /** Original AcroForm field name, when this came from an existing form. */
  acroName?: string;
  /** Right-to-left text direction; inferred from the label when detected. */
  rtl?: boolean;
}

export interface PageInfo {
  index: number;
  width: number;
  height: number;
  rotation: number;
}

/** What the detection API returns per page, before it becomes a `Field`. */
export interface DetectedField {
  kind: FieldKind;
  label?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  confidence?: number;
}
