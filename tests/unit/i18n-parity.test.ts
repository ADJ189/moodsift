import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { evaluateModelBudgets } from '../../scripts/eval-multilingual-models.mjs';
import { formatMessage, loadLocaleMessages, SUPPORTED_MESSAGE_LANGS, t } from '../../src/lib/i18n/messages.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');

function extractPlaceholders(s: string): string[] {
  return [...s.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]!).sort();
}

test('all message packs share identical keys and placeholder tokens with en.json', () => {
  const en = JSON.parse(readFileSync(resolve(ROOT, 'messages/en.json'), 'utf8')) as Record<string, string>;
  const enKeys = Object.keys(en).filter((k) => k !== '$schema').sort();
  assert.ok(enKeys.length >= 15);
  assert.equal(SUPPORTED_MESSAGE_LANGS.length, 15);

  for (const lang of SUPPORTED_MESSAGE_LANGS) {
    const dict = JSON.parse(readFileSync(resolve(ROOT, `messages/${lang}.json`), 'utf8')) as Record<string, string>;
    const keys = Object.keys(dict).filter((k) => k !== '$schema').sort();
    assert.deepEqual(keys, enKeys, `messages/${lang}.json keys must match en.json`);
    for (const k of enKeys) {
      assert.ok(typeof dict[k] === 'string' && dict[k].trim().length > 0, `${lang}.${k} must be non-empty`);
      assert.deepEqual(
        extractPlaceholders(dict[k]!),
        extractPlaceholders(en[k]!),
        `${lang}.${k} placeholders must match en.${k}`
      );
    }
  }
});

test('lazy message loader formats placeholders and falls back cleanly to English', async () => {
  const hi = await loadLocaleMessages('hi-IN');
  assert.ok(hi.quiz_skip && hi.quiz_skip !== 'Skip');
  assert.equal(formatMessage('Hidden: {count}', { count: 4 }), 'Hidden: 4');
  assert.equal(t('backfill_unrated_tv', { count: 3 }, 'en-US'), '3 TV titles without age ratings were hidden to stay family-safe.');
  assert.equal(t('quiz_skip', undefined, 'pl-PL'), 'Skip');
});

test('multilingual model evaluation budgets confirm none fit CF Workers 25 MiB single-file limit', () => {
  const rows = evaluateModelBudgets();
  assert.ok(rows.length >= 3);
  assert.ok(rows.every((r) => !r.fitsWorkersStatic));
  const e5 = rows.find((r) => r.id.includes('multilingual-e5-small'));
  assert.ok(e5 && e5.totalDownloadMb > 130 && e5.downloadMultipleVsBaseline > 3.5);
});
