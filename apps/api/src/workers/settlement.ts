import { assertLedgerMode, disconnectPrisma, getPrisma } from '../lib/prisma.js';
import { processDuePeriods } from '../services/supporter.js';

try {
  await assertLedgerMode();
  await processDuePeriods(await getPrisma());
} finally {
  await disconnectPrisma();
}
