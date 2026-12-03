import assert from 'node:assert/strict';
import test from 'node:test';
import { convertImageForVision, formatTextAttachment } from '../src/media/converter.js';
import { clearGiphyCache, searchGiphyGif } from '../src/media/giphyService.js';
import { extractMediaLinks } from '../src/media/linkResolver.js';
import { assertSafePublicUrl } from '../src/utils/ssrf.js';

// Minimal valid 1x1 transparent GIF89a
const TINY_GIF_BASE64 = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

test('convertImageForVision converts GIF to PNG', async () => {
  const gifBuf = Buffer.from(TINY_GIF_BASE64, 'base64');
  const converted = await convertImageForVision(gifBuf, 'image/gif');
  assert.equal(converted.mime, 'image/png');
  // PNG magic bytes: 89 50 4E 47
  assert.deepEqual(Array.from(converted.buffer.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);
});

test('formatTextAttachment wraps code and truncates long files', () => {
  const lines = Array.from({ length: 1600 }, (_, i) => `const x${i} = ${i};`).join('\n');
  const out = formatTextAttachment(Buffer.from(lines, 'utf8'), 'sample.ts');
  assert.ok(out.startsWith('```typescript\n'));
  assert.ok(out.includes('Tệp đã được rút gọn'));
});

test('extractMediaLinks extracts direct image links and deduplicates existing URLs', async () => {
  const text =
    'Xem ảnh này nè https://cdn.discordapp.com/attachments/1/2/cat.png?ex=1&is=2&hm=3 và https://example.com/dog.jpg';
  const items = await extractMediaLinks(text, [
    'https://cdn.discordapp.com/attachments/1/2/cat.png?ex=old',
  ]);
  assert.equal(items.length, 1);
  assert.equal(items[0]!.filename, 'dog.jpg');
});

test('assertSafePublicUrl blocks private/loopback/metadata/non-http URLs', async () => {
  await assert.rejects(() => assertSafePublicUrl('http://127.0.0.1:8080/secret'));
  await assert.rejects(() => assertSafePublicUrl('http://localhost/admin'));
  await assert.rejects(() => assertSafePublicUrl('http://169.254.169.254/latest/meta-data'));
  await assert.rejects(() => assertSafePublicUrl('http://192.168.1.1/'));
  await assert.rejects(() => assertSafePublicUrl('file:///etc/passwd'));

  const ok = await assertSafePublicUrl('https://8.8.8.8/dns', { skipDnsLookup: true });
  assert.equal(ok.hostname, '8.8.8.8');
});

test('extractMediaLinks ignores Tenor URLs after Tenor removal', async () => {
  const items = await extractMediaLinks('Xem nè https://tenor.com/view/anime-blush-gif-123456');
  assert.deepEqual(items, []);
});

test('searchGiphyGif queries Giphy API, caches results, and handles empty/error inputs', async () => {
  clearGiphyCache();

  // Empty key or query returns null without fetching
  let fetchCalls = 0;
  const countingFetch: typeof fetch = async () => {
    fetchCalls += 1;
    return new Response('{}', { status: 200 });
  };
  assert.equal(await searchGiphyGif('', { apiKey: 'giphy_key', fetchFn: countingFetch }), null);
  assert.equal(await searchGiphyGif('anime blush', { apiKey: '', fetchFn: countingFetch }), null);
  assert.equal(fetchCalls, 0);

  // Successful search + cache hit on second call
  const requestedUrls: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    requestedUrls.push(String(input));
    return new Response(
      JSON.stringify({
        data: [
          { images: { downsized_medium: { url: 'https://media1.giphy.com/media/abc/giphy.gif' } } },
          { images: { fixed_height: { url: 'https://media2.giphy.com/media/def/200.gif' } } },
        ],
      }),
      { status: 200 },
    );
  };

  const first = await searchGiphyGif('anime   blush', {
    apiKey: 'test_giphy_key',
    rating: 'pg',
    fetchFn: mockFetch,
    randomFn: () => 0,
  });
  assert.equal(first, 'https://media1.giphy.com/media/abc/giphy.gif');
  assert.equal(requestedUrls.length, 1);
  assert.ok(requestedUrls[0]!.includes('api.giphy.com/v1/gifs/search'));
  assert.ok(requestedUrls[0]!.includes('q=anime+blush'));
  assert.ok(requestedUrls[0]!.includes('rating=pg'));

  const second = await searchGiphyGif('anime blush', {
    apiKey: 'test_giphy_key',
    rating: 'pg',
    fetchFn: mockFetch,
    randomFn: () => 0.9,
  });
  assert.equal(second, 'https://media2.giphy.com/media/def/200.gif');
  assert.equal(requestedUrls.length, 1);

  // HTTP error returns null gracefully
  const errorFetch: typeof fetch = async () => new Response('Forbidden', { status: 403 });
  assert.equal(
    await searchGiphyGif('other query', { apiKey: 'bad', fetchFn: errorFetch }),
    null,
  );
});
