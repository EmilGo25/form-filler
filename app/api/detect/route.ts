import Anthropic from '@anthropic-ai/sdk';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { isAllowed, SESSION_COOKIE } from '@/lib/server/auth';
import { isLocalRequest, runWithSubscription } from '@/lib/server/subscription';
import type { DetectedField } from '@/lib/types';

export const runtime = 'nodejs';
export const maxDuration = 300;

const MODEL = process.env.ANTHROPIC_MODEL ?? 'claude-opus-5';
const EFFORT = (process.env.ANTHROPIC_EFFORT ?? 'medium') as
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

/** `subscription` uses the local Claude Code login; anything else uses the API key. */
const USE_SUBSCRIPTION = process.env.DETECT_AUTH === 'subscription';

const SYSTEM = `You locate fillable blanks on a scanned form page so an editor can overlay input boxes on them.

Return one entry per place a person is expected to write, type, or tick. That means:
- text: a blank line, an empty ruled box, a bordered cell awaiting a value, a dotted or underscored run, or empty space after a label such as "Name:", "תאריך:", "ID number".
- checkbox: a small empty square, circle, or bracket pair to tick, including each option of a multiple-choice row.

Rules that matter:
- The box you return is the EMPTY AREA the answer goes into, never the printed label itself. For "Full name: ______", the box covers the underscores, not the words.
- Every option in a list gets its own checkbox entry. A row of five squares is five entries.
- A table of blank cells gets one text entry per cell.
- Skip anything already printed on the page: headings, body text, instructions, page numbers, logos, signatures already present, and lines that are part of a table border rather than a blank to fill.
- Skip a signature or stamp area only if it is already filled; an empty signature line is a text field.
- Set label to the nearest printed text that names the blank, copied verbatim in its own language and script. Leave it out if nothing names it.
- confidence is your own estimate from 0 to 1 that this really is a blank to fill.

Coordinates are pixels in the image you were given: x and y are the top-left corner, width and height the size of the box. Keep boxes tight around the writable area — a text blank is usually the height of one line of text, not the height of the whole row.

If the page has nothing to fill in, return an empty list. Do not invent fields to be helpful.`;

const SCHEMA = {
  type: 'object',
  properties: {
    fields: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['text', 'checkbox'] },
          label: { type: 'string' },
          x: { type: 'integer' },
          y: { type: 'integer' },
          width: { type: 'integer' },
          height: { type: 'integer' },
          confidence: { type: 'number' },
        },
        required: ['kind', 'x', 'y', 'width', 'height', 'confidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['fields'],
  additionalProperties: false,
} as const;

interface RawField {
  kind: 'text' | 'checkbox';
  label?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
}

export async function POST(request: Request) {
  // proxy.ts already checks this; repeated here because this route spends money.
  if (!isAllowed((await cookies()).get(SESSION_COOKIE)?.value)) {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  }

  if (USE_SUBSCRIPTION) {
    if (!isLocalRequest(request)) {
      return NextResponse.json(
        { error: 'Subscription detection only accepts requests from this computer.' },
        { status: 403 },
      );
    }
  } else if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: 'ANTHROPIC_API_KEY is not set. Add it to .env.local to enable detection.' },
      { status: 501 },
    );
  }

  let body: { image?: string; width?: number; height?: number; hint?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { image, width, height, hint } = body;
  if (!image || !width || !height) {
    return NextResponse.json(
      { error: 'image, width and height are required' },
      { status: 400 },
    );
  }

  const base64 = image.includes(',') ? image.slice(image.indexOf(',') + 1) : image;

  const content: Anthropic.ContentBlockParam[] = [
    {
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: base64 },
    },
    {
      type: 'text',
      text: [
        `This page image is ${width} x ${height} pixels.`,
        hint ? `Text already extracted from this page:\n${hint.slice(0, 4000)}` : '',
        'List every blank a person must fill in.',
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];

  try {
    let parsed: { fields: RawField[] };
    let usage: unknown;

    if (USE_SUBSCRIPTION) {
      const result = await runWithSubscription<{ fields: RawField[] }>({
        model: MODEL,
        effort: EFFORT,
        system: SYSTEM,
        schema: SCHEMA,
        content,
        signal: request.signal,
      });
      parsed = result.output;
      usage = result.usage;
    } else {
      const response = await new Anthropic().messages.create({
        model: MODEL,
        max_tokens: 16000,
        system: SYSTEM,
        output_config: {
          effort: EFFORT,
          format: { type: 'json_schema', schema: SCHEMA },
        },
        messages: [{ role: 'user', content }],
      });

      if (response.stop_reason === 'refusal') {
        return NextResponse.json(
          { error: 'The model declined to analyse this page.' },
          { status: 422 },
        );
      }

      const text = response.content.find((block) => block.type === 'text')?.text;
      if (!text) {
        return NextResponse.json({ fields: [], usage: response.usage });
      }
      parsed = JSON.parse(text);
      usage = response.usage;
    }

    // Normalise to fractions of the page so the client is resolution-independent.
    const fields: DetectedField[] = (parsed.fields ?? [])
      .filter((f) => f.width > 0 && f.height > 0)
      .map((f) => ({
        kind: f.kind,
        label: f.label?.trim() || undefined,
        x: clamp(f.x / width),
        y: clamp(f.y / height),
        w: clamp(f.width / width),
        h: clamp(f.height / height),
        confidence: f.confidence,
      }))
      .filter((f) => f.w > 0.004 && f.h > 0.002 && f.x + f.w <= 1.02 && f.y + f.h <= 1.02);

    return NextResponse.json({ fields, usage });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Detection failed';
    const status = error instanceof Anthropic.APIError ? error.status ?? 502 : 502;
    return NextResponse.json({ error: message }, { status });
  }
}

function clamp(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}
