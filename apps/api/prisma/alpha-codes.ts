import { randomBytes } from 'node:crypto';
import { assertLedgerMode, disconnectPrisma, getPrisma } from '../src/lib/prisma.js';
import { hash, sandboxOnly } from '../src/services/ledger.js';

sandboxOnly();
try {
  await assertLedgerMode();
  const db = await getPrisma();
  const expiresAt = new Date(Date.now() + 30 * 86400000);
  const issuedById = process.env.ALPHA_CODE_ISSUER ?? 'alpha-reviewer';
  const codes = await db.$transaction(async tx => {
    const result = [];
    for (const role of ['listener', 'artist', 'creators'] as const) {
      if (process.env.ALPHA_CREATORS_ONLY === 'true' && role !== 'creators') continue;
      const code = 'MINT-' + (role === 'creators' ? 'BOTH' : role === 'artist' ? 'ART' : 'FAN') + '-' + randomBytes(9).toString('hex').toUpperCase();
      const invite = await tx.alphaCohortInvite.create({ data: {
        tokenHash: hash(code), issuedById, cohort: 'alpha-' + role, reusable: true, expiresAt,
        allowedRoles: role === 'creators' ? ['listener','buyer','artist'] : role === 'artist' ? ['artist'] : ['listener','buyer'],
      } });
      result.push({ role, code, id: invite.id, expiresAt });
    }
    return result;
  });
  console.log(JSON.stringify(codes, null, 2));
} finally {
  await disconnectPrisma();
}
