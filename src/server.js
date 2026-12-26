import { loadConfig } from './config.js';
import { createApp } from './app.js';

const config = loadConfig();
const app = createApp(config);
const server = app.listen(config.port, () => {
  console.log(`Shree Motors running on port ${config.port} (data: ${config.dataDir})`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => { app.close(); process.exit(0); }));
}
