import { buildApp } from './app.js';

const app = await buildApp();

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  app.log.info({ signal }, 'Shutting down application');

  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    app.log.error(error, 'Graceful shutdown failed');
    process.exit(1);
  }
}

process.once('SIGINT', () => {
  void shutdown('SIGINT');
});

process.once('SIGTERM', () => {
  void shutdown('SIGTERM');
});

try {
  await app.listen({ host: app.config.host, port: app.config.port });
} catch (error) {
  app.log.error(error, 'Failed to start application');
  process.exit(1);
}
