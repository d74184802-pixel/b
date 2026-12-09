import type { Prisma } from "@prisma/client";

/** Supply the business reference to the balance trigger on this transaction's connection. */
export async function setWalletMovement(
  tx: Prisma.TransactionClient,
  source: string,
  reference: string,
) {
  await tx.$executeRaw`SELECT set_config('app.wallet_movement', ${JSON.stringify({ source, reference })}, true)`;
}
