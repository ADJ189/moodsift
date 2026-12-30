# Taste Catalog Fixture Schema

Date: 2026-12-30
Scope: Track A test harness only. This fixture is synthetic and must never be
presented as real accuracy evidence.

## Files

- `tests/fixtures/taste-catalog.json` — deterministic 240-title synthetic catalog.
- `tests/fixtures/taste-ratings.synthetic.json` — deterministic 216 synthetic
  ratings across six personas, with timestamps and a `synthetic: true` marker.
- `scripts/generate-taste-catalog.mjs` — generator and validator.

Regenerate and verify:

```powershell
node scripts/generate-taste-catalog.mjs
node scripts/generate-taste-catalog.mjs --check
```

The generator records a SHA-256 over the canonical `JSON.stringify` value.
Committed fixture hashes:

- catalog: `aee1c67b4d280e7188325fd098451755938be02197c2c81b0cea554ecabff9e1`
- ratings wrapper file (`ratingsFileHash`): `053bc6b7d3c51cbd73ab4ba1b2c01abf1fd81f6958761217a2ac61c9346a5749`
- normalized ratings array (`dataset.ratingsHash` in `scripts/taste-eval.mjs` reports): `b2ff9a2b18a2ab4a510bbf5d95790a63429605bef93708a13abefe23483ba3d6`

## Catalog Item

Each item follows the `RichCatalogItem` shape used by Taste v2/v3, with
fictional titles/overviews:

| Field | Type | Notes |
| --- | --- | --- |
| `id` | positive integer | TMDB-style numeric id; collides across movie/TV by design |
| `title` | non-empty string | fictional title |
| `year` | integer | covers classic / mid / recent eras |
| `type` | `"movie" \| "series"` | derived from `tmdbType` |
| `tmdbType` | `"movie" \| "tv"` | media key namespace |
| `posterPath`, `backdropPath` | `null` | no artwork dependency |
| `genreIds` | number[] | TMDB genre ids where mapped |
| `genres` | string[] | all 21 expanded genres covered across catalog |
| `vibe` | string[] | dark / light / intellectual / feelgood / epic |
| `language` | string | `en`, `fr`, `es`, `ja`, `ko` |
| `era` | `"classic" \| "mid" \| "recent"` | all three covered |
| `voteAverage`, `voteCount`, `popularity` | finite number | synthetic metadata |
| `overview` | string | includes missing, non-English, and >600-char cases |
| `keywords` | string[] | theme keywords; some items intentionally empty |
| `peopleIds` | number[] | synthetic ids |
| `runtimeMin` | integer | synthetic runtime |

**Media-key rule:** every key is `movie:<id>` or `tv:<id>` (never a bare
numeric id). The fixture intentionally contains both `movie:<id>` and
`tv:<id>` for the same numeric id.

**Hidden themes:** eight theme clusters are encoded in overview/keyword text:
`orbital`, `heist`, `grief`, `coming-of-age`, `wilderness`, `courtroom`,
`kitchen`, `cyberpunk`.

## Synthetic Ratings

`taste-ratings.synthetic.json` is a wrapper object:

```json
{
  "format": "moodsift-taste-ratings-fixture",
  "formatVersion": 1,
  "synthetic": true,
  "ratings": [
    { "key": "movie:1", "value": 4.5, "timestampMs": 1798588800000, "source": "in-app", "persona": "genre-loyal" }
  ]
}
```

- `synthetic: true` is mandatory; every report/table that uses this file must
  be labelled synthetic.
- Values are half-star ratings in `[0.5, 5.0]`.
- Six personas: `genre-loyal`, `eclectic`, `era-bound`, `family-safe`,
  `recency-shift`, `polarized`.
- Timestamps span the year before `2026-12-30T00:00:00Z` so temporal 75/25
  splits are deterministic.

## Validation Rules

`validateCatalog` fails loudly on schema violations, duplicate media keys,
missing eras/genres, missing movie/TV id collisions, or non-finite numbers.

`validateRatings` fails on malformed keys, out-of-range values, or when the
fraction of ratings whose key is absent from the catalog exceeds the default
threshold of **5%** (`maxUnmatchedRatio = 0.05`). The real-data catalog snapshot
is expected to include every rated title, so any real run above this threshold
is treated as a data-layout error.

## Privacy

`data-private/`, `*.ratings.csv`, `taste-vectors*.json`, and local model cache
directories are gitignored. The committed golden vector file is named
`taste-golden-vectors.json` so it is not matched by `taste-vectors*.json`.
