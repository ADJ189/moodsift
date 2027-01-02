// Wave 3 Task 3.3: unit tests for local quiz answer persistence (cinematch-last-quiz:v1).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearLastQuiz,
  LAST_QUIZ_STORAGE_KEY,
  loadLastQuiz,
  saveLastQuiz,
} from '../../src/lib/quiz-storage.ts';
import { mockLocalStorage, restoreLocalStorage } from './storage-mock-helper.ts';

test('quiz storage saves, loads, and clears valid quiz answers', () => {
  const store = new Map<string, string>();
  mockLocalStorage(store);
  try {
    assert.equal(LAST_QUIZ_STORAGE_KEY, 'cinematch-last-quiz:v1');
    assert.equal(loadLastQuiz(), null);

    saveLastQuiz({
      mood: 'scifi',
      format: 'miniseries',
      era: 'recent_3y',
      vibe: 'intellectual',
      language: 'ko',
      contentType: 'live_action',
      company: 'teens',
    });

    assert.deepEqual(loadLastQuiz(), {
      mood: 'scifi',
      format: 'miniseries',
      era: 'recent_3y',
      vibe: 'intellectual',
      language: 'ko',
      contentType: 'live_action',
      company: 'teens',
    });

    clearLastQuiz();
    assert.equal(loadLastQuiz(), null);
  } finally {
    restoreLocalStorage();
  }
});

test('quiz storage strips unknown values and falls back to null on corrupt JSON', () => {
  const store = new Map<string, string>();
  mockLocalStorage(store);
  try {
    store.set(LAST_QUIZ_STORAGE_KEY, '{not valid json');
    assert.equal(loadLastQuiz(), null);

    store.set(
      LAST_QUIZ_STORAGE_KEY,
      JSON.stringify({
        mood: 'injected_mood',
        format: 'movie',
        era: 'classic_70s',
        vibe: 'nope',
        language: 'hi',
        company: 'hacker',
        extra: 'ignore_me',
      }),
    );
    assert.deepEqual(loadLastQuiz(), {
      format: 'movie',
      era: 'classic_70s',
      language: 'hi',
    });

    // All invalid fields -> null
    store.set(LAST_QUIZ_STORAGE_KEY, JSON.stringify({ mood: 'bad', format: 'bad' }));
    assert.equal(loadLastQuiz(), null);
  } finally {
    restoreLocalStorage();
  }
});
