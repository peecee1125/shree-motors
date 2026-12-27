import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { startBackupSchedule, clearHeartbeat } from './backup.js';
import { backfillPhotoHashes } from './photo-hash.js';

const config = loadConfig();
const app = createApp(config);
const stopBackups = startBackupSchedule(config);
const server = app.listen(config.port, () => {
  console.log(`Shree Motors running on port ${config.port}`);
  console.log(`  database: ${config.dbFile}\n  photos:   ${config.photosDir}\n  backups:  ${config.backupDir}`);
  backfillPhotoHashes(app.repo, config.photosDir).catch((err) => console.error('Photo fingerprints', err));
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => {
    stopBackups();
    clearHeartbeat(config);
    app.close();
    process.exit(0);
  }));
}
