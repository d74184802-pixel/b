export type AgentPendingRequestPayload = {
  id: string;
  requestId: string;
  user: { id: string; name: string; phone: string };
  amount: number;
  transactionId: string;
  screenshotUrl: string | null;
  createdAt: string;
};

type PendingRequestRow = {
  id: string;
  requestId: string;
  amount: number;
  transactionId: string | null;
  submittedAt?: Date | null;
  screenshotUrl: string | null;
  createdAt: Date;
  user: { id: string; name: string; phone: string };
};

export const toAgentPendingRequest = (
  item: PendingRequestRow
): AgentPendingRequestPayload => ({
  id: item.id,
  requestId: item.requestId,
  user: item.user,
  amount: item.amount,
  transactionId: item.transactionId ?? "",
  screenshotUrl: item.screenshotUrl ?? null,
  createdAt: (item.submittedAt ?? item.createdAt).toISOString(),
});
