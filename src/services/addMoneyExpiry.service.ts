import { prisma } from "../config/prisma";
import { emitWalletPaymentEvent } from "../socket/socket";

const EXPIRE_AFTER_MS = 30 * 60 * 1000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

let interval: NodeJS.Timeout | null = null;

export const expirePendingAddMoneyRequests = async (): Promise<void> => {
  const expiresBefore = new Date(Date.now() - EXPIRE_AFTER_MS);

  const requests = await prisma.addMoneyRequest.findMany({
    where: {
      status: "PENDING",
      createdAt: { lt: expiresBefore },
    },
    select: { id: true, userId: true, requestId: true, amount: true },
  });

  for (const request of requests) {
    const updated = await prisma.addMoneyRequest.updateMany({
      where: { id: request.id, status: "PENDING" },
      data: { status: "EXPIRED", remarks: "Request expired" },
    });

    if (updated.count === 1) {
      emitWalletPaymentEvent(request.userId, "payment-expired", {
        requestId: request.requestId,
        amount: request.amount,
        status: "EXPIRED",
      });
    }
  }
};

export const startAddMoneyExpiryJob = (): void => {
  if (interval) {
    return;
  }

  interval = setInterval(() => {
    void expirePendingAddMoneyRequests().catch((error) => {
      console.error("Add money expiry job failed", error);
    });
  }, SWEEP_INTERVAL_MS);
};
