// src/lib/quiz-storage.ts
//
// Local-only persistence for the user's most recent quiz answers so they
// can jump straight back in or tweak one preference instead of re-answering
// every step. Strictly validated against known option vocabularies.
//
// Pure TypeScript, zero Svelte imports, Node 26 strip-only safe.

import { safeGet, safeRemove, safeSet } from './storage.ts';
import type { Company, ContentType, Era, Format, Language, MoodOption, QuizAnswers, Vibe } from './types.ts';

export const LAST_QUIZ_STORAGE_KEY = 'cinematch-last-quiz:v1';

const MOODS = new Set<string>([
  'thriller', 'comedy', 'drama', 'scifi', 'horror', 'adventure',
  'anime', 'cartoon', 'sitcom', 'romance', 'fantasy', 'crime',
  'true_story', 'standup', 'superhero', 'reality', 'surprise',
]);
const FORMATS = new Set<string>(['movie', 'series', 'miniseries', 'both']);
const ERAS = new Set<string>(['classic', 'mid', 'recent', 'recent_3y', 'classic_70s', 'pre_1970', 'any']);
const VIBES = new Set<string>(['dark', 'light', 'intellectual', 'feelgood', 'epic']);
const LANGUAGES = new Set<string>([
  'english', 'subtitles', 'any_lang',
  'en', 'hi', 'es', 'ko', 'ja', 'fr', 'pt', 'de', 'it', 'ar',
  'ta', 'te', 'ml', 'bn', 'zh', 'tr', 'ru', 'th', 'id', 'pl',
]);
const CONTENT_TYPES = new Set<string>(['anime', 'cartoon', 'sitcom', 'live_action']);
const COMPANIES = new Set<string>(['solo', 'date', 'friends', 'family', 'young_kids', 'teens', 'parents']);

function sanitizeQuiz(raw: unknown): QuizAnswers | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const out: QuizAnswers = {};
  if (typeof obj.mood === 'string' && MOODS.has(obj.mood)) out.mood = obj.mood as MoodOption;
  if (typeof obj.format === 'string' && FORMATS.has(obj.format)) out.format = obj.format as Format;
  if (typeof obj.era === 'string' && ERAS.has(obj.era)) out.era = obj.era as Era;
  if (typeof obj.vibe === 'string' && VIBES.has(obj.vibe)) out.vibe = obj.vibe as Vibe;
  if (typeof obj.language === 'string' && LANGUAGES.has(obj.language)) out.language = obj.language as Language;
  if (typeof obj.contentType === 'string' && CONTENT_TYPES.has(obj.contentType)) out.contentType = obj.contentType as ContentType;
  if (typeof obj.company === 'string' && COMPANIES.has(obj.company)) out.company = obj.company as Company;
  return Object.keys(out).length > 0 ? out : null;
}

export function loadLastQuiz(): QuizAnswers | null {
  const raw = safeGet(LAST_QUIZ_STORAGE_KEY);
  if (!raw) return null;
  try {
    return sanitizeQuiz(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveLastQuiz(answers: QuizAnswers): boolean {
  const clean = sanitizeQuiz(answers);
  if (!clean) return false;
  return safeSet(LAST_QUIZ_STORAGE_KEY, JSON.stringify(clean));
}

export function clearLastQuiz(): boolean {
  return safeRemove(LAST_QUIZ_STORAGE_KEY);
}
