import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, createRepo } from '../src/db.js';
import { backfillPhotoHashes } from '../src/photo-hash.js';

test('older photos get fingerprints in the background; missing files are reported once and skipped', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-hash-'));
  const db = openDb(path.join(dir, 'test.db'));
  const repo = createRepo(db);
  try {
    fs.writeFileSync(path.join(dir, 'a.jpg'), 'photo a');
    const p = (filePath, sha256) => ({ filePath, mimeType: 'image/jpeg', size: 1, sha256 });
    repo.createBill('MH12AB1234', null, '2026-12-26', [p('a.jpg'), p('gone.jpg'), p('known.jpg', 'already')]);
    const errors = [];
    const log = { log() {}, error: (m) => errors.push(m) };

    assert.equal(await backfillPhotoHashes(repo, dir, log), 1);
    const hashes = db.prepare('SELECT file_path, sha256 FROM photos ORDER BY id').all().map((r) => [r.file_path, r.sha256]);
    assert.deepEqual(hashes, [
      ['a.jpg', crypto.createHash('sha256').update('photo a').digest('hex')],
      ['gone.jpg', null],
      ['known.jpg', 'already'],
    ]);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /gone\.jpg.*ENOENT/);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
