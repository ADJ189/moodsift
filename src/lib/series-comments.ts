// src/lib/series-comments.ts
//
// Pure comment sanitizer & normalizer for Series Graph (show/episode) and
// Films Graph (movie) member comments. Zero Svelte imports, zero HTML output,
// Node 26 strip-only safe.

import { safeHttpsUrl } from './url-safety.ts';

export type CommentToken =
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'mention'; readonly label: string };

export interface NormalizedComment {
  readonly id: string;
  readonly authorName: string;
  readonly authorUrl: string | null;
  readonly tokens: readonly CommentToken[];
  readonly createdAt: string | null;
  readonly likes: number;
  readonly isReview: boolean;
  readonly reviewRating: number | null;
  readonly isSpoiler: boolean;
  readonly deleted: boolean;
  readonly replies: readonly NormalizedComment[];
}

const MENTION_RE = /@\[[A-Za-z0-9_-]{1,64}:([^\]\r\n]{1,60})\]/g;
const MAX_CONTENT_LEN = 4_000;
const MAX_COMMENTS_PER_LEVEL = 50;

/**
 * Splits plain-text comment content into safe text and `@Name` mention tokens.
 * Never interprets or strips into HTML — consumers render every token via
 * framework text nodes.
 */
export function tokenizeCommentText(raw: string): CommentToken[] {
  const text = raw.slice(0, MAX_CONTENT_LEN);
  if (!text) return [];

  const tokens: CommentToken[] = [];
  let cursor = 0;
  MENTION_RE.lastIndex = 0;
  for (let match = MENTION_RE.exec(text); match !== null; match = MENTION_RE.exec(text)) {
    if (match.index > cursor) {
      tokens.push({ kind: 'text', value: text.slice(cursor, match.index) });
    }
    const label = (match[1] ?? '').trim();
    if (label) {
      tokens.push({ kind: 'mention', label: `@${label}` });
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) {
    tokens.push({ kind: 'text', value: text.slice(cursor) });
  }
  return tokens;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function finiteNonNegInt(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function finiteRating(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(n) || n < 0 || n > 10) return null;
  return Math.round(n * 10) / 10;
}

function cleanString(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

function normalizeOne(
  raw: unknown,
  depth: number,
  maxDepth: number,
  defaultSpoiler: boolean,
  fallbackId: string,
): NormalizedComment | null {
  const obj = asRecord(raw);
  if (!obj) return null;

  const id = cleanString(obj.id, 64) || fallbackId;
  const deleted = obj.deleted === true || obj.is_deleted === true || obj.status === 'deleted';
  const authorObj = asRecord(obj.author) ?? asRecord(obj.user);
  const authorName = deleted
    ? 'Deleted'
    : cleanString(authorObj?.name ?? authorObj?.username ?? obj.author_name, 80) || 'Member';
  const authorUrl = deleted
    ? null
    : safeHttpsUrl(authorObj?.profile_url ?? authorObj?.url ?? obj.author_url);

  const rawContent = deleted ? '' : cleanString(obj.content ?? obj.body ?? obj.text, MAX_CONTENT_LEN);
  const tokens = deleted ? [] : tokenizeCommentText(rawContent);

  const createdRaw = cleanString(obj.created_at ?? obj.createdAt ?? obj.date, 40);
  const createdAt = createdRaw && Number.isFinite(Date.parse(createdRaw)) ? createdRaw : null;

  const likes = finiteNonNegInt(obj.likes ?? obj.like_count ?? obj.likes_count);
  const reviewRating = finiteRating(obj.review_rating ?? obj.rating);
  const isReview = obj.is_review === true || reviewRating !== null;

  const hasExplicitSpoiler = typeof obj.is_spoiler === 'boolean';
  const isSpoiler = deleted ? false : hasExplicitSpoiler ? (obj.is_spoiler as boolean) : defaultSpoiler;

  const replies: NormalizedComment[] = [];
  if (depth < maxDepth && Array.isArray(obj.replies)) {
    const slice = obj.replies.slice(0, MAX_COMMENTS_PER_LEVEL);
    for (let i = 0; i < slice.length; i++) {
      const child = normalizeOne(slice[i], depth + 1, maxDepth, defaultSpoiler, `${id}-r${i}`);
      if (child) replies.push(child);
    }
  }

  // Drop empty non-deleted comments with no replies so blank cards never render.
  if (!deleted && tokens.length === 0 && replies.length === 0) return null;

  return {
    id,
    authorName,
    authorUrl,
    tokens,
    createdAt,
    likes,
    isReview,
    reviewRating,
    isSpoiler,
    deleted,
    replies,
  };
}

export interface NormalizeCommentsOptions {
  /** Maximum nested reply depth (API documents replies nested up to 3 levels). */
  readonly maxDepth?: number;
  /** Default spoiler flag when `is_spoiler` is absent (true for episode threads). */
  readonly defaultSpoiler?: boolean;
}

export function normalizeCommentTree(
  rawList: unknown,
  options: NormalizeCommentsOptions = {},
): NormalizedComment[] {
  const maxDepth = Math.max(0, Math.min(3, options.maxDepth ?? 3));
  const defaultSpoiler = options.defaultSpoiler ?? true;

  let list: unknown[] = [];
  if (Array.isArray(rawList)) {
    list = rawList;
  } else {
    const obj = asRecord(rawList);
    if (obj && Array.isArray(obj.comments)) list = obj.comments;
    else if (obj && Array.isArray(obj.items)) list = obj.items;
  }

  const out: NormalizedComment[] = [];
  const slice = list.slice(0, MAX_COMMENTS_PER_LEVEL);
  for (let i = 0; i < slice.length; i++) {
    const normalized = normalizeOne(slice[i], 0, maxDepth, defaultSpoiler, `c-${i}`);
    if (normalized) out.push(normalized);
  }
  return out;
}
