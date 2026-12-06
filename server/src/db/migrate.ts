import { createConfig } from '../config';
import { createDatabase, runMigrations } from './index';

const config = createConfig();
const conn = createDatabase(config.databasePath);
try {
  runMigrations(conn.db);
  console.log(`Migrations applied successfully to ${config.databasePath}`);
} finally {
  conn.close();
}
