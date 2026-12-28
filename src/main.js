/**
 * Process entry point: load config and listen on loopback. There is no database
 * and no state on disk - the page owns its data in the browser.
 */

import { loadConfig } from './config.js';
import { isGmailConfigured } from './import/gmailImap.js';
import { createServer } from './server.js';

/**
 * What the startup log says about the alerts feed. The web app URL can carry a
 * secret id and token, so only its origin is printed.
 * @param {{ alertsFeedUrl?: string | null, alertsFeedPath?: string | null }} config
 * @returns {string}
 */
function describeAlertsFeed(config) {
  if (typeof config.alertsFeedUrl === 'string' && config.alertsFeedUrl.trim() !== '') {
    try {
      return `url ${new URL(config.alertsFeedUrl).origin}`;
    } catch {
      return 'url (invalid)';
    }
  }
  return config.alertsFeedPath ?? 'off (optional)';
}

function main() {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    console.error(`Job Tracker could not start: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
    return;
  }

  const server = createServer({ config });

  server.on('error', (err) => {
    console.error(`Job Tracker could not listen on ${config.host}:${config.port}: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });

  server.listen(config.port, config.host, () => {
    const address = server.address();
    const port = address !== null && typeof address === 'object' ? address.port : config.port;
    console.log(`Job Tracker listening on http://${config.host}:${port}`);
    console.log('data: this browser (localStorage); nothing is stored on disk');
    console.log(`bookmarks: ${config.bookmarksPath ?? '(not set)'}`);
    console.log(`folder: ${config.folderPath}`);
    console.log(`gmail import: ${isGmailConfigured(config.gmail) ? 'on' : 'off (optional)'}`);
    console.log(`alerts feed: ${describeAlertsFeed(config)}`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
