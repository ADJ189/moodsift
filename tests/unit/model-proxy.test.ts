// Unit test (Node `node --test` / Bun `bun test`): the /models/ relay remains
// strict (allow-list, pinning, methods, ranges, redirect hops) without making
// any network request.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  allowedModels,
  encodeFilePath,
  handleModelProxy,
  isAllowedUpstreamUrl,
  isValidRange,
  parseModelPath,
  upstreamUrlFor,
} from '../../worker/model-proxy.ts';

const [repo, sha] = [...allowedModels().entries()][0]!;
const okPath = `/models/${repo}/resolve/${sha}/config.json`;

test('the catalogue pins a full 40-character revision for every repo', () => {
  assert.equal(allowedModels().size > 0, true);
  for (const [r, rev] of allowedModels()) {
    assert.equal(/^[0-9a-f]{40}$/.test(rev), true, `${r} is pinned to a full SHA`);
  }
});

test('pinned GET path parses; mutable revisions and unknown repos do not', () => {
  const parsed = parseModelPath(okPath);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.route.repo, repo);
    assert.equal(parsed.route.revision, sha);
    assert.equal(parsed.route.file, 'config.json');
  }
  assert.deepEqual(parseModelPath(`/models/${repo}/resolve/main/config.json`), { ok: false, status: 404, message: 'Model revision not available.' });
  assert.deepEqual(parseModelPath(`/models/${repo}/resolve/${'a'.repeat(40)}/config.json`), { ok: false, status: 404, message: 'Model revision not available.' });
  assert.deepEqual(parseModelPath('/models/evil/repo/resolve/' + sha + '/config.json'), { ok: false, status: 404, message: 'Model not available.' });
  assert.deepEqual(parseModelPath(`/models/${repo}/blob/${sha}/config.json`), { ok: false, status: 404, message: 'Not found.' });
});

test('encoded traversal and malformed escapes are rejected', () => {
  for (const file of ['%2e%2e/secret', 'a%2Fb', 'a%5Cb', '%zz', '..%2f..']) {
    const result = parseModelPath(`/models/${repo}/resolve/${sha}/${file}`);
    assert.equal(result.ok, false, file);
  }
  assert.equal(parseModelPath(`/models/${repo}/resolve/${sha}/`).ok, false);
});

test('range syntax accepts one bounded byte range only', () => {
  for (const good of ['bytes=0-', 'bytes=0-15', 'bytes=10-20']) assert.equal(isValidRange(good), true, good);
  for (const bad of ['', 'bytes=-', 'bytes=20-10', 'bytes=0-1,3-4', 'items=0-1', 'bytes=abc']) assert.equal(isValidRange(bad), false, bad);
});

test('upstream URLs must stay on the Hugging Face origin', () => {
  assert.equal(isAllowedUpstreamUrl(new URL('https://huggingface.co/a/b')), true);
  assert.equal(isAllowedUpstreamUrl(new URL('https://cdn-lfs.hf.co/a/b')), true);
  assert.equal(isAllowedUpstreamUrl(new URL('http://huggingface.co/a/b')), false);
  assert.equal(isAllowedUpstreamUrl(new URL('https://huggingface.co.evil.test/a/b')), false);
  assert.equal(isAllowedUpstreamUrl(new URL('https://evil.test/a/b')), false);
  assert.equal(isAllowedUpstreamUrl(new URL('https://user:pass@huggingface.co/a/b')), false);
  assert.equal(isAllowedUpstreamUrl(new URL('https://huggingface.co:8443/a/b')), false);
});

test('upstream URL is rebuilt from constants, not the request', () => {
  const parsed = parseModelPath(okPath);
  if (!parsed.ok) throw new Error('fixture must parse');
  const url = upstreamUrlFor(parsed.route);
  assert.equal(url.origin, 'https://huggingface.co');
  assert.equal(url.pathname, `/${repo}/resolve/${sha}/config.json`);
  assert.equal(encodeFilePath('onnx/model q8.onnx'), 'onnx/model%20q8.onnx');
});

test('handleModelProxy rejects non-GET/HEAD and bad ranges without fetching', async () => {
  let fetched = 0;
  const fetchImpl = () => {
    fetched++;
    return Promise.resolve(new Response('nope'));
  };
  const post = await handleModelProxy(new Request(`https://moodsift.test${okPath}`, { method: 'POST' }), undefined, { fetchImpl });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
  const badRange = await handleModelProxy(new Request(`https://moodsift.test${okPath}`, { headers: { range: 'bytes=9-1' } }), undefined, { fetchImpl });
  assert.equal(badRange.status, 416);
  assert.equal(fetched, 0);
});

test('handleModelProxy streams an approved response and forwards Range', async () => {
  const seen: { url?: string; range?: string | null } = {};
  const fetchImpl = (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    seen.url = url;
    seen.range = new Headers(init?.headers).get('range');
    return Promise.resolve(new Response('abcdef', { status: 206, headers: { 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', 'content-range': 'bytes 0-5/10', 'set-cookie': 'nope' } }));
  };
  const res = await handleModelProxy(
    new Request(`https://moodsift.test${okPath}`, { headers: { range: 'bytes=0-5' } }),
    undefined,
    { fetchImpl }
  );
  assert.equal(res.status, 206);
  assert.equal(await res.text(), 'abcdef');
  assert.equal(seen.url?.startsWith(`https://huggingface.co/${repo}/resolve/${sha}/`), true);
  assert.equal(seen.range, 'bytes=0-5');
  assert.equal(res.headers.get('content-range'), 'bytes 0-5/10');
  // Upstream credentials must never be relayed to the browser.
  assert.equal(res.headers.get('set-cookie'), null);
});

test('handleModelProxy refuses redirects off the Hugging Face hosts', async () => {
  const fetchImpl = () =>
    Promise.resolve(new Response(null, { status: 302, headers: { location: 'https://evil.test/model.bin' } }));
  const res = await handleModelProxy(new Request(`https://moodsift.test${okPath}`), undefined, { fetchImpl });
  assert.equal(res.status, 502);
  assert.notEqual(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
});

test('HEAD never carries a body, including errors', async () => {
  const fetchImpl = () => Promise.resolve(new Response(null, { status: 200, headers: { 'content-type': 'text/plain' } }));
  const ok = await handleModelProxy(new Request(`https://moodsift.test${okPath}`, { method: 'HEAD' }), undefined, { fetchImpl });
  assert.equal(ok.status, 200);
  assert.equal(ok.body, null);
  const missing = await handleModelProxy(new Request('https://moodsift.test/models/nope/resolve/main/x', { method: 'HEAD' }));
  assert.equal(missing.body, null);
});
