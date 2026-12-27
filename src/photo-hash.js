import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file)
      .on('error', reject)
      .on('data', (chunk) => h.update(chunk))
      .on('end', () => resolve(h.digest('hex')));
  });
}

// Fills in fingerprints for photos saved before they were recorded. Runs in the background a few at a time;
// missing files are skipped (and logged) rather than retried forever.
export async function backfillPhotoHashes(repo, photosDir, log = console) {
  let afterId = 0;
  let done = 0;
  for (;;) {
    const batch = repo.photosWithoutHash(afterId, 50);
    if (!batch.length) break;
    for (const p of batch) {
      afterId = p.id;
      try {
        repo.setPhotoHash(p.id, await hashFile(path.join(photosDir, p.file_path)));
        done += 1;
      } catch (err) {
        log.error(`Photo ${p.id}: cannot read ${p.file_path} (${err.code || err.message})`);
      }
    }
  }
  if (done) log.log(`Recorded fingerprints for ${done} older photos`);
  return done;
}
