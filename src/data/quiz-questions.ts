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

export const QUIZ_QUESTIONS: QuizQuestion[] = [
  {
    id: 'mood',
    question: "What's your mood?",
    subtitle: 'Pick the feeling you want tonight',
    initialVisible: 8,
    filterOptions: filterMoodOptions,
    options: [
      { label: 'Thrilled & on-edge', value: 'thriller', icon: '⚡' },
      { label: 'Laughing out loud', value: 'comedy', icon: '😂' },
      { label: 'Deeply moved', value: 'drama', icon: '💔' },
      { label: 'Mind completely blown', value: 'scifi', icon: '🚀' },
      { label: 'Scared & screaming', value: 'horror', icon: '👻' },
      { label: 'Epic adventure', value: 'adventure', icon: '🗺️' },
      { label: 'Surprise me', value: 'surprise', icon: '🎲' },
      { label: 'Romance', value: 'romance', icon: '💌' },
      { label: 'Fantasy worlds', value: 'fantasy', icon: '🐉' },
      { label: 'Crime & mystery', value: 'crime', icon: '🕵️' },
      { label: 'True stories', value: 'true_story', icon: '📖' },
      { label: 'Stand-up comedy', value: 'standup', icon: '🎤' },
      { label: 'Superhero', value: 'superhero', icon: '🦸' },
      { label: 'Reality TV', value: 'reality', icon: '📺' },
    ],
  },
  {
    id: 'format',
    question: 'Movie or series?',
    subtitle: 'One sitting, or a whole binge',
    filterOptions: filterFormatOptions,
    options: [
      { label: 'Movie — done in one sitting', value: 'movie', icon: '🎬' },
      { label: 'Series — binge-worthy', value: 'series', icon: '📺' },
      { label: 'No preference', value: 'both', icon: '🌀' },
      { label: 'Miniseries — limited run', value: 'miniseries', icon: '🎯' },
    ],
  },
  {
    id: 'era',
    question: 'Any era preference?',
    subtitle: 'When was it made',
    initialVisible: 4,
    options: [
      { label: 'Classic — pre-2000', value: 'classic', icon: '🎞️' },
      { label: '2000 – 2015', value: 'mid', icon: '📼' },
      { label: 'Recent — 2016+', value: 'recent', icon: '✨' },
      { label: 'No preference', value: 'any', icon: '🌀' },
      { label: 'Last 3 years', value: 'recent_3y', icon: '🆕' },
      { label: '70s – 90s', value: 'classic_70s', icon: '🕺' },
      { label: 'Pre-1970', value: 'pre_1970', icon: '🎥' },
    ],
  },
  {
    id: 'vibe',
    question: 'Pick your vibe',
    subtitle: 'The overall tone',
    options: [
      { label: 'Dark & gritty', value: 'dark', icon: '🌑' },
      { label: 'Light & fun', value: 'light', icon: '☀️' },
      { label: 'Thought-provoking', value: 'intellectual', icon: '🧠' },
      { label: 'Feel-good & warm', value: 'feelgood', icon: '🌈' },
      { label: 'Epic & grand', value: 'epic', icon: '🏔️' },
    ],
    filterOptions: filterVibeOptions,
  },
  {
    id: 'language',
    question: 'Language preference?',
    subtitle: 'Subtitles OK, English only, or a regional language',
    initialVisible: 6,
    options: [
      { label: 'English only', value: 'english', icon: '🔤' },
      { label: 'Subtitles are fine', value: 'subtitles', icon: '💬' },
      { label: 'No preference', value: 'any_lang', icon: '🌀' },
      { label: 'Hindi', value: 'hi', icon: '🇮🇳' },
      { label: 'Spanish', value: 'es', icon: '🇪🇸' },
      { label: 'Korean', value: 'ko', icon: '🇰🇷' },
      { label: 'Japanese', value: 'ja', icon: '🇯🇵' },
      { label: 'French', value: 'fr', icon: '🇫🇷' },
      { label: 'Portuguese', value: 'pt', icon: '🇧🇷' },
      { label: 'German', value: 'de', icon: '🇩🇪' },
      { label: 'Italian', value: 'it', icon: '🇮🇹' },
      { label: 'Arabic', value: 'ar', icon: '🌍' },
      { label: 'Tamil', value: 'ta', icon: '🇮🇳' },
      { label: 'Telugu', value: 'te', icon: '🇮🇳' },
      { label: 'Malayalam', value: 'ml', icon: '🇮🇳' },
      { label: 'Bengali', value: 'bn', icon: '🇧🇩' },
      { label: 'Mandarin', value: 'zh', icon: '🇨🇳' },
      { label: 'Turkish', value: 'tr', icon: '🇹🇷' },
      { label: 'Russian', value: 'ru', icon: '🇷🇺' },
      { label: 'Thai', value: 'th', icon: '🇹🇭' },
      { label: 'Indonesian', value: 'id', icon: '🇮🇩' },
      { label: 'Polish', value: 'pl', icon: '🇵🇱' },
      { label: 'English (ISO)', value: 'en', icon: '🇬🇧' },
    ],
  },
  {
    id: 'contentType',
    question: 'One more thing — any particular style?',
    subtitle: 'Akinator mode: pick whatever fits, or skip if it\u2019s all fair game',
    options: [
      { label: 'Anime', value: 'anime', icon: '\ud83c\udf8c' },
      { label: 'Cartoon / animated', value: 'cartoon', icon: '\ud83c\udfa8' },
      { label: 'Sitcom energy', value: 'sitcom', icon: '\ud83d\udecb\ufe0f' },
      { label: 'Live-action, no preference', value: 'live_action', icon: '\ud83c\udfa5' },
    ],
  },
  {
    id: 'company',
    question: "Who's watching?",
    subtitle: 'Sets the tone and age rating for the picks',
    initialVisible: 6,
    options: [
      { label: 'Solo', value: 'solo', icon: '🙋' },
      { label: 'Date night', value: 'date', icon: '💑' },
      { label: 'Friends', value: 'friends', icon: '🎉' },
      { label: 'Family + kids', value: 'family', icon: '👨‍👩‍👧' },
      { label: 'Young kids (G/TV-G)', value: 'young_kids', icon: '🧸' },
      { label: 'Teens (PG-13/TV-14)', value: 'teens', icon: '🎒' },
      { label: 'Parents night', value: 'parents', icon: '🌙' },
    ],
  },
];
