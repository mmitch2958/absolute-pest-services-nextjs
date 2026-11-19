/**
 * Minimal PDF 1.4 writer used by server-rendered documents.
 *
 * The legacy app generated PDFs in the browser with `jspdf` +
 * `jspdf-autotable`. APS has no PDF dependency and its lockfile cannot be
 * regenerated on the build host, so documents are emitted here with the
 * built-in Helvetica faces only. Output is deterministic, dependency-free and
 * runs on the server.
 *
 * This module holds the generic pieces (text measurement, wrapping, page
 * operations and file serialization). Document layouts live in their own
 * modules, for example `report-pdf.ts`.
 */

export const PAGE_WIDTH = 612; // US Letter, points
export const PAGE_HEIGHT = 792;

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export const PDF_INK: Rgb = { r: 0.12, g: 0.16, b: 0.22 };
export const PDF_MUTED: Rgb = { r: 0.42, g: 0.45, b: 0.5 };
export const PDF_BRAND: Rgb = { r: 0.086, g: 0.4, b: 0.2 };
export const PDF_RULE: Rgb = { r: 0.88, g: 0.89, b: 0.91 };
export const PDF_WHITE: Rgb = { r: 1, g: 1, b: 1 };

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// ---------------------------------------------------------------------------
// Text measurement (Helvetica widths, in 1/1000 em, from the standard AFM)
// ---------------------------------------------------------------------------

const HELVETICA_WIDTHS: Record<string, number> = {
  ' ': 278, '!': 278, '"': 355, '#': 556, $: 556, '%': 889, '&': 667, "'": 191,
  '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278,
  '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556,
  ':': 278, ';': 278, '<': 584, '=': 584, '>': 584, '?': 556, '@': 1015,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722,
  I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667,
  Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667,
  Y: 667, Z: 611,
  '[': 278, '\\': 278, ']': 278, '^': 469, _: 556, '`': 333,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556,
  i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556,
  q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500,
  y: 500, z: 500,
  '{': 334, '|': 260, '}': 334, '~': 584,
};

/** Width of one line of text, in points, for the built-in Helvetica faces. */
export function measureText(text: string, size: number, bold = false): number {
  let width = 0;
  for (const ch of text) {
    width += HELVETICA_WIDTHS[ch] ?? 556;
  }
  // Bold Helvetica is slightly wider; 5% keeps wrapped lines clear of the edge.
  return (width / 1000) * size * (bold ? 1.05 : 1);
}

/**
 * Greedy word wrap. Long unbroken tokens are split by character so a URL or a
 * long product name can never overflow its column.
 */
export function wrapText(text: string, maxWidth: number, size: number, bold = false): string[] {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (clean === '') return [];

  const lines: string[] = [];
  let line = '';

  const pushLine = () => {
    if (line !== '') {
      lines.push(line);
      line = '';
    }
  };

  for (const word of clean.split(' ')) {
    if (word === '') continue;
    const candidate = line === '' ? word : `${line} ${word}`;
    if (measureText(candidate, size, bold) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line !== '') {
      pushLine();
      if (measureText(word, size, bold) <= maxWidth) {
        line = word;
        continue;
      }
    }
    // Break an oversized single word.
    let piece = '';
    for (const ch of word) {
      if (piece !== '' && measureText(piece + ch, size, bold) > maxWidth) {
        lines.push(piece);
        piece = ch;
      } else {
        piece += ch;
      }
    }
    line = piece;
  }
  pushLine();
  return lines;
}

// ---------------------------------------------------------------------------
// Value formatting
// ---------------------------------------------------------------------------

export function formatMoney(value: string | number | null | undefined): string {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[^0-9.-]/g, ''));
  return `$${(Number.isFinite(n) ? n : 0).toFixed(2)}`;
}

/** Renders the calendar date exactly as stored, without a time-zone shift. */
export function formatPdfDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const raw = value instanceof Date ? value.toISOString() : String(value);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '—';
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return '—';
  return `${month} ${Number(match[3])}, ${match[1]}`;
}

/** Renders an instant in America/New_York for report footers. */
export function formatPdfTimestamp(value: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(value);
}

// ---------------------------------------------------------------------------
// PDF writer
// ---------------------------------------------------------------------------

/** Maps characters the PDF WinAnsi text cannot represent and typographic quotes. */
export function sanitizePdfText(text: string): string {
  return String(text ?? '')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u2022\u00B7]/g, '-')
    .replace(/\t/g, ' ')
    .replace(/[^\x20-\x7E]/g, '?');
}

export function escapePdfText(text: string): string {
  return sanitizePdfText(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function num(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export interface TextOptions {
  size?: number;
  bold?: boolean;
  color?: Rgb;
}

export class PdfWriter {
  private pages: string[][] = [];
  private current: string[] = [];
  /** Distance from the top edge to the next baseline. */
  cursor: number;

  constructor(private readonly margin: number = 48) {
    this.cursor = margin;
  }

  beginPage(): void {
    if (this.current.length > 0) this.pages.push(this.current);
    this.current = [];
    this.cursor = this.margin;
  }

  get pageCount(): number {
    return this.pages.length + (this.current.length > 0 ? 1 : 0);
  }

  text(text: string, x: number, yTop: number, opts: TextOptions = {}): void {
    const size = opts.size ?? 9;
    const font = opts.bold ? 'F2' : 'F1';
    const color = opts.color ?? PDF_INK;
    const py = PAGE_HEIGHT - yTop;
    this.current.push(
      `${num(color.r)} ${num(color.g)} ${num(color.b)} rg`,
      `BT /${font} ${num(size)} Tf 1 0 0 1 ${num(x)} ${num(py)} Tm (${escapePdfText(text)}) Tj ET`,
    );
  }

  rightText(text: string, rightX: number, yTop: number, opts: TextOptions = {}): void {
    const size = opts.size ?? 9;
    const width = measureText(sanitizePdfText(text), size, opts.bold ?? false);
    this.text(text, rightX - width, yTop, opts);
  }

  centeredText(text: string, centerX: number, yTop: number, opts: TextOptions = {}): void {
    const size = opts.size ?? 9;
    const width = measureText(sanitizePdfText(text), size, opts.bold ?? false);
    this.text(text, centerX - width / 2, yTop, opts);
  }

  fillRect(x: number, yTop: number, width: number, height: number, color: Rgb): void {
    const py = PAGE_HEIGHT - yTop - height;
    this.current.push(`${num(color.r)} ${num(color.g)} ${num(color.b)} rg ${num(x)} ${num(py)} ${num(width)} ${num(height)} re f`);
  }

  line(x1: number, yTop1: number, x2: number, yTop2: number, color = PDF_RULE, width = 0.6): void {
    this.current.push(
      `${num(color.r)} ${num(color.g)} ${num(color.b)} RG ${num(width)} w`,
      `${num(x1)} ${num(PAGE_HEIGHT - yTop1)} m ${num(x2)} ${num(PAGE_HEIGHT - yTop2)} l S`,
    );
  }

  finish(): Uint8Array {
    if (this.current.length > 0) {
      this.pages.push(this.current);
      this.current = [];
    }
    return serialize(this.pages);
  }
}

function serialize(pages: string[][]): Uint8Array {
  const pageCount = pages.length;
  const firstPageObject = 5;
  const totalObjects = 4 + pageCount * 2;

  const objects: string[] = new Array(totalObjects + 1).fill('');
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

  const kids: string[] = [];
  pages.forEach((ops, index) => {
    const pageObject = firstPageObject + index * 2;
    const contentObject = pageObject + 1;
    kids.push(`${pageObject} 0 R`);

    const stream = ops.join('\n');
    objects[pageObject] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObject} 0 R >>`;
    objects[contentObject] =
      `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
  });

  objects[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pageCount} >>`;

  const chunks: string[] = [];
  let offset = 0;
  const push = (chunk: string) => {
    chunks.push(chunk);
    offset += Buffer.byteLength(chunk, 'latin1');
  };

  push('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');

  const offsets: number[] = new Array(totalObjects + 1).fill(0);
  for (let i = 1; i <= totalObjects; i += 1) {
    offsets[i] = offset;
    push(`${i} 0 obj\n${objects[i]}\nendobj\n`);
  }

  const xrefOffset = offset;
  push(`xref\n0 ${totalObjects + 1}\n`);
  push('0000000000 65535 f \n');
  for (let i = 1; i <= totalObjects; i += 1) {
    push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return new Uint8Array(Buffer.from(chunks.join(''), 'latin1'));
}
