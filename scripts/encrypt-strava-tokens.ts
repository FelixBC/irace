/**
 * One-shot migration: re-encrypt all `User.stravaTokens` rows currently stored
 * in plaintext, using `STRAVA_TOKEN_ENCRYPTION_KEY` from the env.
 *
 * Run after the env var is set in Vercel and locally:
 *   STRAVA_TOKEN_ENCRYPTION_KEY=<base64> tsx scripts/encrypt-strava-tokens.ts
 *
 * Idempotent: rows already in `{ _enc: 'v1', … }` shape are skipped.
 */
import { PrismaClient, Prisma } from '@prisma/client';
import { encryptTokens, isEncryptionEnabled } from '../server/stravaTokenCrypto.js';

async function main() {
  if (!isEncryptionEnabled()) {
    console.error('STRAVA_TOKEN_ENCRYPTION_KEY is not set — refusing to run.');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const users = await prisma.user.findMany({
      where: { stravaTokens: { not: Prisma.JsonNullValueFilter.DbNull } },
      select: { id: true, stravaTokens: true },
    });

    let migrated = 0;
    let skipped = 0;

    for (const u of users) {
      const tokens = u.stravaTokens;
      if (
        tokens &&
        typeof tokens === 'object' &&
        (tokens as { _enc?: unknown })._enc === 'v1'
      ) {
        skipped += 1;
        continue;
      }
      const re = encryptTokens(tokens) as Prisma.InputJsonValue;
      await prisma.user.update({
        where: { id: u.id },
        data: { stravaTokens: re },
      });
      migrated += 1;
    }

    console.log(`Done. Migrated ${migrated}, skipped ${skipped}, total ${users.length}.`);
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
