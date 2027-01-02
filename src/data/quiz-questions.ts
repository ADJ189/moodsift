import type { QuizQuestion, QuizAnswers, QuizOption } from '../lib/types';

// Options that would directly contradict or just restate the mood answer,
// keyed by mood — used to narrow the vibe question so it never asks
// something like "light & fun" right after "scared & screaming".
const VIBE_EXCLUDE_BY_MOOD: Partial<Record<string, string[]>> = {
  horror: ['feelgood', 'light'],
  thriller: ['feelgood', 'light'],
  comedy: ['dark'],
  sitcom: ['dark'],
};

function filterVibeOptions(answers: QuizAnswers, options: QuizOption[]): QuizOption[] {
  const exclude = answers.mood ? VIBE_EXCLUDE_BY_MOOD[answers.mood] : undefined;
  if (!exclude) return options;
  const filtered = options.filter((o) => !exclude.includes(o.value));
  // Never leave fewer than two choices — if a mood somehow excludes almost
  // everything, fall back to the full list rather than a near-empty one.
  return filtered.length >= 2 ? filtered : options;
}

function filterFormatOptions(answers: QuizAnswers, options: QuizOption[]): QuizOption[] {
  if (answers.mood === 'reality') return options.filter((o) => o.value !== 'movie');
  if (answers.mood === 'standup') return options.filter((o) => o.value !== 'miniseries');
  return options;
}

function filterMoodOptions(answers: QuizAnswers, options: QuizOption[]): QuizOption[] {
  if (answers.format === 'movie') return options.filter((o) => o.value !== 'reality');
  return options;
}

type OptionTuple = readonly [label: string, value: string, icon: string];

function toOptions(rows: readonly OptionTuple[]): QuizOption[] {
  return rows.map(([label, value, icon]) => ({ label, value, icon }));
}

export const QUIZ_QUESTIONS: QuizQuestion[] = [
  {
    id: 'mood',
    question: "What's your mood?",
    subtitle: 'Pick the feeling you want tonight',
    initialVisible: 8,
    filterOptions: filterMoodOptions,
    options: toOptions([
      ['Thrilled & on-edge', 'thriller', '⚡'],
      ['Laughing out loud', 'comedy', '😂'],
      ['Deeply moved', 'drama', '💔'],
      ['Mind completely blown', 'scifi', '🚀'],
      ['Scared & screaming', 'horror', '👻'],
      ['Epic adventure', 'adventure', '🗺️'],
      ['Surprise me', 'surprise', '🎲'],
      ['Romance', 'romance', '💌'],
      ['Fantasy worlds', 'fantasy', '🐉'],
      ['Crime & mystery', 'crime', '🕵️'],
      ['True stories', 'true_story', '📖'],
      ['Stand-up comedy', 'standup', '🎤'],
      ['Superhero', 'superhero', '🦸'],
      ['Reality TV', 'reality', '📺'],
    ]),
  },
  {
    id: 'format',
    question: 'Movie or series?',
    subtitle: 'One sitting, or a whole binge',
    filterOptions: filterFormatOptions,
    options: toOptions([
      ['Movie — done in one sitting', 'movie', '🎬'],
      ['Series — binge-worthy', 'series', '📺'],
      ['No preference', 'both', '🌀'],
      ['Miniseries — limited run', 'miniseries', '🎯'],
    ]),
  },
  {
    id: 'era',
    question: 'Any era preference?',
    subtitle: 'When was it made',
    initialVisible: 4,
    options: toOptions([
      ['Classic — pre-2000', 'classic', '🎞️'],
      ['2000 – 2015', 'mid', '📼'],
      ['Recent — 2016+', 'recent', '✨'],
      ['No preference', 'any', '🌀'],
      ['Last 3 years', 'recent_3y', '🆕'],
      ['70s – 90s', 'classic_70s', '🕺'],
      ['Pre-1970', 'pre_1970', '🎥'],
    ]),
  },
  {
    id: 'vibe',
    question: 'Pick your vibe',
    subtitle: 'The overall tone',
    options: toOptions([
      ['Dark & gritty', 'dark', '🌑'],
      ['Light & fun', 'light', '☀️'],
      ['Thought-provoking', 'intellectual', '🧠'],
      ['Feel-good & warm', 'feelgood', '🌈'],
      ['Epic & grand', 'epic', '🏔️'],
    ]),
    filterOptions: filterVibeOptions,
  },
  {
    id: 'language',
    question: 'Language preference?',
    subtitle: 'Subtitles OK, English only, or a regional language',
    initialVisible: 6,
    options: toOptions([
      ['English only', 'english', '🔤'],
      ['Subtitles are fine', 'subtitles', '💬'],
      ['No preference', 'any_lang', '🌀'],
      ['Hindi', 'hi', '🇮🇳'],
      ['Spanish', 'es', '🇪🇸'],
      ['Korean', 'ko', '🇰🇷'],
      ['Japanese', 'ja', '🇯🇵'],
      ['French', 'fr', '🇫🇷'],
      ['Portuguese', 'pt', '🇧🇷'],
      ['German', 'de', '🇩🇪'],
      ['Italian', 'it', '🇮🇹'],
      ['Arabic', 'ar', '🌍'],
      ['Tamil', 'ta', '🇮🇳'],
      ['Telugu', 'te', '🇮🇳'],
      ['Malayalam', 'ml', '🇮🇳'],
      ['Bengali', 'bn', '🇧🇩'],
      ['Mandarin', 'zh', '🇨🇳'],
      ['Turkish', 'tr', '🇹🇷'],
      ['Russian', 'ru', '🇷🇺'],
      ['Thai', 'th', '🇹🇭'],
      ['Indonesian', 'id', '🇮🇩'],
      ['Polish', 'pl', '🇵🇱'],
      ['English (ISO)', 'en', '🇬🇧'],
    ]),
  },
  {
    id: 'contentType',
    question: 'One more thing — any particular style?',
    subtitle: 'Akinator mode: pick whatever fits, or skip if it\u2019s all fair game',
    options: toOptions([
      ['Anime', 'anime', '\ud83c\udf8c'],
      ['Cartoon / animated', 'cartoon', '\ud83c\udfa8'],
      ['Sitcom energy', 'sitcom', '\ud83d\udecb\ufe0f'],
      ['Live-action, no preference', 'live_action', '\ud83c\udfa5'],
    ]),
  },
  {
    id: 'company',
    question: "Who's watching?",
    subtitle: 'Sets the tone and age rating for the picks',
    initialVisible: 6,
    options: toOptions([
      ['Solo', 'solo', '🙋'],
      ['Date night', 'date', '💑'],
      ['Friends', 'friends', '🎉'],
      ['Family + kids', 'family', '👨‍👩‍👧'],
      ['Young kids (G/TV-G)', 'young_kids', '🧸'],
      ['Teens (PG-13/TV-14)', 'teens', '🎒'],
      ['Parents night', 'parents', '🌙'],
    ]),
  },
];
