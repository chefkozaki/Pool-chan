import assert from 'node:assert/strict';
import test from 'node:test';
import { convertImageForVision, formatTextAttachment } from '../src/media/converter.js';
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
