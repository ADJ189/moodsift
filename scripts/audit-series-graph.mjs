#!/usr/bin/env node
// scripts/audit-series-graph.mjs
//
// Phase 0 manual coverage audit for Series Graph (30 TV series) and
// Films Graph (12 movies). Reads SERIES_GRAPH_KEY (required) and optional
// TMDB_TOKEN / TMDB_KEY strictly from process environment variables.
//
// Usage:
//   $env:SERIES_GRAPH_KEY = '...'
//   node scripts/audit-series-graph.mjs
//
// Never writes raw API payloads to disk (terms compliance). Prints a single
// Markdown summary table plus go/no-go gate evaluation to stdout.

const SG_BASE = 'https://api.seriesgraph.com/v1';
const TMDB_BASE = 'https://api.themoviedb.org/3';
const REQUEST_GAP_MS = 500; // <= 2 req/s (well below Series Graph's 5 req/s cap)
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_EPISODE_BYTES = 524_288; // Matches worker/series-graph-proxy.ts episodes route cap

const TV_SAMPLE = [
  // Globally popular (8)
  { id: 1396, title: 'Breaking Bad', bucket: 'popular' },
  { id: 1399, title: 'Game of Thrones', bucket: 'popular' },
  { id: 2316, title: 'The Office (US)', bucket: 'popular' },
  { id: 60059, title: 'Better Call Saul', bucket: 'popular' },
  { id: 66732, title: 'Stranger Things', bucket: 'popular' },
  { id: 95396, title: 'Severance', bucket: 'popular' },
  { id: 76479, title: 'The Boys', bucket: 'popular' },
  { id: 1418, title: 'The Big Bang Theory', bucket: 'popular' },
  // Anime (6 — includes cour-split and long-running)
  { id: 1429, title: 'Attack on Titan', bucket: 'anime' },
  { id: 37854, title: 'One Piece', bucket: 'anime' },
  { id: 85937, title: 'Demon Slayer', bucket: 'anime' },
  { id: 95479, title: 'Jujutsu Kaisen', bucket: 'anime' },
  { id: 13916, title: 'Death Note', bucket: 'anime' },
  { id: 209867, title: 'Frieren', bucket: 'anime' },
  // Indian / regional-language (6)
  { id: 84105, title: 'Sacred Games', bucket: 'regional' },
  { id: 84112, title: 'Mirzapur', bucket: 'regional' },
  { id: 93352, title: 'The Family Man', bucket: 'regional' },
  { id: 101352, title: 'Panchayat', bucket: 'regional' },
  { id: 93405, title: 'Squid Game', bucket: 'regional' },
  { id: 70523, title: 'Dark', bucket: 'regional' },
  // Recent (5)
  { id: 100088, title: 'The Last of Us', bucket: 'recent' },
  { id: 126308, title: 'Shogun', bucket: 'recent' },
  { id: 136315, title: 'The Bear', bucket: 'recent' },
  { id: 106379, title: 'Fallout', bucket: 'recent' },
  { id: 94997, title: 'House of the Dragon', bucket: 'recent' },
  // Obscure / older catalogue (5)
  { id: 1438, title: 'The Wire', bucket: 'classic' },
  { id: 1398, title: 'The Sopranos', bucket: 'classic' },
  { id: 1920, title: 'Twin Peaks', bucket: 'classic' },
  { id: 10142, title: 'Frasier', bucket: 'classic' },
  { id: 1855, title: 'Black Books', bucket: 'classic' },
];

const MOVIE_SAMPLE = [
  // Popular (4)
  { id: 27205, title: 'Inception', bucket: 'popular' },
  { id: 157336, title: 'Interstellar', bucket: 'popular' },
  { id: 155, title: 'The Dark Knight', bucket: 'popular' },
  { id: 496243, title: 'Parasite', bucket: 'popular' },
  // Regional (3)
  { id: 579974, title: 'RRR', bucket: 'regional' },
  { id: 20453, title: '3 Idiots', bucket: 'regional' },
  { id: 256040, title: 'Baahubali', bucket: 'regional' },
  // Recent (3)
  { id: 693134, title: 'Dune: Part Two', bucket: 'recent' },
  { id: 872585, title: 'Oppenheimer', bucket: 'recent' },
  { id: 912649, title: 'Venom: The Last Dance', bucket: 'recent' },
  // Classic / obscure (2)
  { id: 550, title: 'Fight Club', bucket: 'classic' },
  { id: 629, title: 'The Usual Suspects', bucket: 'classic' },
];

const sgKey = (process.env.SERIES_GRAPH_KEY ?? '').trim();
const tmdbToken = (process.env.TMDB_TOKEN ?? '').trim().replace(/^Bearer\s+/i, '');
const tmdbKey = (process.env.TMDB_KEY ?? '').trim();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function median(nums) {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

async function sgGet(path) {
  await sleep(REQUEST_GAP_MS);
  const url = `${SG_BASE}${path}`;
  const t0 = performance.now();
  const attempt = async () =>
    fetch(url, {
      headers: { Accept: 'application/json', 'X-API-Key': sgKey },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

  let res = await attempt();
  if (res.status === 429) {
    const retryAfter = Math.min(10, Math.max(1, Number.parseInt(res.headers.get('retry-after') ?? '2', 10) || 2));
    await sleep(retryAfter * 1000);
    res = await attempt();
  }
  const elapsedMs = Math.round(performance.now() - t0);
  const text = await res.text();
  const bytes = Buffer.byteLength(text, 'utf8');
  if (!res.ok) return { ok: false, status: res.status, bytes, elapsedMs, json: null };
  try {
    return { ok: true, status: res.status, bytes, elapsedMs, json: JSON.parse(text) };
  } catch {
    return { ok: false, status: res.status, bytes, elapsedMs, json: null };
  }
}

async function getTmdbAiredCount(tvId) {
  if (!tmdbToken && !tmdbKey) return null;
  const url = new URL(`${TMDB_BASE}/tv/${tvId}`);
  if (!tmdbToken && tmdbKey) url.searchParams.set('api_key', tmdbKey);
  const headers = { Accept: 'application/json' };
  if (tmdbToken) headers.Authorization = `Bearer ${tmdbToken}`;
  try {
    const res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data.number_of_episodes === 'number' ? data.number_of_episodes : null;
  } catch {
    return null;
  }
}

function extractEpisodesArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.episodes)) return payload.episodes;
  if (Array.isArray(payload?.seasons)) {
    return payload.seasons.flatMap((s) =>
      Array.isArray(s?.episodes) ? s.episodes.map((e) => ({ ...e, season: e.season ?? s.season_number ?? s.season })) : []
    );
  }
  return [];
}

function extractCommentsArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.comments)) return payload.comments;
  if (Array.isArray(payload?.items)) return payload.items;
  return [];
}

async function run() {
  if (!sgKey) {
    console.log('# Phase 0 Series Graph / Films Graph Audit\n');
    console.log('SERIES_GRAPH_KEY is not set in the local environment.');
    console.log(`Configured sample: ${TV_SAMPLE.length} TV series + ${MOVIE_SAMPLE.length} movies.`);
    console.log('Run with: $env:SERIES_GRAPH_KEY="<key>"; node scripts/audit-series-graph.mjs');
    process.exitCode = process.argv.includes('--dry-run') ? 0 : 1;
    return;
  }

  console.log('# Phase 0 Coverage Audit Results\n');
  console.log('| Bucket | Title | TMDB ID | Found | Votes | Eps (SG/TMDB) | Median Ep Votes | >=25 | >=100 | Show Comments | Ep Bytes | Latency |');
  console.log('| --- | --- | ---: | :---: | ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: |');

  const tvRows = [];
  let maxEpBytes = 0;
  let seasonZeroNote = 'not-tested';
  let epSpoilerFieldSeen = 'unknown';

  for (const item of TV_SAMPLE) {
    const showRes = await sgGet(`/shows/${item.id}`);
    if (!showRes.ok || !showRes.json) {
      tvRows.push({ ...item, found: false, usable: false, status: showRes.status });
      console.log(`| ${item.bucket} | ${item.title} | ${item.id} | no (${showRes.status}) | - | - | - | - | - | - | - | ${showRes.elapsedMs}ms |`);
      continue;
    }

    const epRes = await sgGet(`/shows/${item.id}/episodes`);
    const eps = epRes.ok ? extractEpisodesArray(epRes.json) : [];
    maxEpBytes = Math.max(maxEpBytes, epRes.bytes);

    const votesList = eps
      .map((e) => Number(e?.votes ?? e?.vote_count ?? 0))
      .filter((v) => Number.isFinite(v) && v >= 0);
    const ratedCount = eps.filter((e) => Number(e?.rating ?? e?.community_rating) > 0 && Number(e?.votes ?? e?.vote_count ?? 0) > 0).length;
    const pct25 = eps.length ? Math.round((votesList.filter((v) => v >= 25).length / eps.length) * 100) : 0;
    const pct100 = eps.length ? Math.round((votesList.filter((v) => v >= 100).length / eps.length) * 100) : 0;
    const medVotes = median(votesList);

    const tmdbCount = await getTmdbAiredCount(item.id);
    const hasTmdbBaseline = typeof tmdbCount === 'number' && tmdbCount > 0;
    const ratedRatio = hasTmdbBaseline ? ratedCount / tmdbCount : null;
    const withinWorkerCap = epRes.ok && epRes.bytes <= MAX_EPISODE_BYTES;

    const cRes = await sgGet(`/shows/${item.id}/comments?sort=best&limit=20`);
    const comments = cRes.ok ? extractCommentsArray(cRes.json) : [];

    // Probe episode-level spoiler flag & season 0 once on the first hit with data.
    if (epSpoilerFieldSeen === 'unknown' && eps.length > 0) {
      const topEp = [...eps].sort((a, b) => Number(b?.votes ?? 0) - Number(a?.votes ?? 0))[0];
      const s = topEp?.season ?? topEp?.season_number;
      const e = topEp?.episode ?? topEp?.episode_number;
      if (Number.isInteger(s) && Number.isInteger(e) && e > 0) {
        const epC = await sgGet(`/shows/${item.id}/seasons/${s}/episodes/${e}/comments?sort=best&limit=5`);
        const list = epC.ok ? extractCommentsArray(epC.json) : [];
        if (list.length > 0) {
          epSpoilerFieldSeen = Object.prototype.hasOwnProperty.call(list[0], 'is_spoiler') ? 'present' : 'absent';
        }
      }
    }
    if (seasonZeroNote === 'not-tested' && item.id === 1396) {
      const s0 = await sgGet(`/shows/${item.id}/episodes?season=0`);
      seasonZeroNote = s0.ok ? `200 (${extractEpisodesArray(s0.json).length} eps)` : `${s0.status}`;
    }

    const showVotes = Number(
      showRes.json?.votes ?? showRes.json?.vote_count ?? showRes.json?.show?.votes ?? showRes.json?.show?.vote_count ?? 0,
    );
    const usable = eps.length > 0 && withinWorkerCap && ratedRatio !== null && ratedRatio >= 0.7 && medVotes >= 25;
    const medVotesLabel = Number.isInteger(medVotes) ? String(medVotes) : medVotes.toFixed(1);
    const tmdbLabel = hasTmdbBaseline ? String(tmdbCount) : `unknown (SG ${eps.length})`;
    const bytesLabel = withinWorkerCap ? `${epRes.bytes}B` : `${epRes.bytes}B (>cap)`;
    tvRows.push({
      ...item,
      found: true,
      usable,
      baselineUnknown: !hasTmdbBaseline,
      oversized: !withinWorkerCap,
      medVotes,
      ratedRatio,
    });

    console.log(
      `| ${item.bucket} | ${item.title} | ${item.id} | yes | ${showVotes} | ${ratedCount}/${tmdbLabel} | ${medVotesLabel} | ${pct25}% | ${pct100}% | ${comments.length} | ${bytesLabel} | ${epRes.elapsedMs}ms |`
    );
  }

  console.log('\n## Films Graph Sample (12 movies)\n');
  console.log('| Bucket | Title | TMDB ID | Found | Votes | Comments | is_spoiler | Bytes | Latency |');
  console.log('| --- | --- | ---: | :---: | ---: | ---: | :---: | ---: | ---: |');

  for (const movie of MOVIE_SAMPLE) {
    const fRes = await sgGet(`/films/${movie.id}`);
    if (!fRes.ok || !fRes.json) {
      console.log(`| ${movie.bucket} | ${movie.title} | ${movie.id} | no (${fRes.status}) | - | - | - | ${fRes.bytes}B | ${fRes.elapsedMs}ms |`);
      continue;
    }
    const cRes = await sgGet(`/films/${movie.id}/comments?sort=best&limit=20`);
    const comments = cRes.ok ? extractCommentsArray(cRes.json) : [];
    const hasSpoiler = comments.length > 0 ? (Object.prototype.hasOwnProperty.call(comments[0], 'is_spoiler') ? 'present' : 'absent') : 'n/a';
    const votes = Number(
      fRes.json?.votes ?? fRes.json?.vote_count ?? fRes.json?.film?.votes ?? fRes.json?.film?.vote_count ?? 0,
    );
    console.log(`| ${movie.bucket} | ${movie.title} | ${movie.id} | yes | ${votes} | ${comments.length} | ${hasSpoiler} | ${fRes.bytes}B | ${fRes.elapsedMs}ms |`);
  }

  const gateRows = tvRows.filter((r) => r.bucket === 'popular' || r.bucket === 'recent');
  const unknownBaselineCount = gateRows.filter((r) => r.found && r.baselineUnknown).length;
  const oversizedCount = gateRows.filter((r) => r.found && r.oversized).length;
  const usableCount = gateRows.filter((r) => r.usable).length;
  const pctUsable = gateRows.length > 0 ? (usableCount / gateRows.length) * 100 : 0;
  const inconclusive = unknownBaselineCount > 0;
  const passed = !inconclusive && pctUsable >= 80;
  const verdict = inconclusive ? 'INCONCLUSIVE (TMDB baseline unavailable)' : passed ? 'PASS' : 'FAIL';

  console.log('\n## Gate Summary\n');
  console.log(
    `- Popular + Recent relay-serviceable (<= ${MAX_EPISODE_BYTES}B cap): **${usableCount}/${gateRows.length} (${pctUsable.toFixed(1)}%)** — threshold \`>= 80%\` -> **${verdict}**`,
  );
  if (unknownBaselineCount > 0) {
    console.log(`- Missing TMDB episode baseline in gate sample: **${unknownBaselineCount}** (set \`TMDB_TOKEN\` or \`TMDB_KEY\` for a conclusive gate)`);
  }
  if (oversizedCount > 0) {
    console.log(`- Excluded for exceeding Worker episodes cap: **${oversizedCount}**`);
  }
  console.log(`- Max episodes payload size: **${maxEpBytes} bytes** (Worker cap: \`${MAX_EPISODE_BYTES}\` bytes)`);
  console.log(`- \`?season=0\` probe: **${seasonZeroNote}**`);
  console.log(`- Episode comments \`is_spoiler\` field: **${epSpoilerFieldSeen}**`);

  if (!passed) process.exitCode = 2;
}

run().catch((err) => {
  console.error('Audit script failed:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
