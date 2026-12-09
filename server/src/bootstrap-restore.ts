/** Apply or recover a staged restore before opening the live database. */
import { config, DB_FILE, LEGACY_DB_FILES } from './config.js';
import { applyPendingRestore } from './util/restore.js';

applyPendingRestore(config.dataDir, config.dbPath, [DB_FILE, ...LEGACY_DB_FILES]);
