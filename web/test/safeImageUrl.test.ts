// Img only puts image-safe addresses in <img src> (run: npm test -w web).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeImageUrl } from '../src/api/client.ts';

test('safeImageUrl keeps server paths, http(s), image data: and blob: URLs', () => {
  assert.equal(safeImageUrl('/api/v1/images/abc?w=260'), '/api/v1/images/abc?w=260');
  assert.equal(safeImageUrl('https://image.tmdb.org/t/p/w500/x.jpg'), 'https://image.tmdb.org/t/p/w500/x.jpg');
  assert.equal(safeImageUrl('http://192.168.1.20:8484/logo.png'), 'http://192.168.1.20:8484/logo.png');
  assert.equal(safeImageUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.match(safeImageUrl('blob:http://localhost/1234-5678') ?? '', /^blob:/);
});

test('safeImageUrl refuses other schemes and empty values', () => {
  for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:x', 'file:///etc/passwd', '', null, undefined]) {
    assert.equal(safeImageUrl(bad), undefined, String(bad));
  }
});
