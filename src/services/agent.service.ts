import { Agent, Prisma, Role, User } from "@prisma/client";
import { prisma } from "../config/prisma";
import { isAgentUserOnline } from "./agentPresence.service";
import { toAgentPendingRequest } from "../utils/agentPendingPayload";

type AgentUserPick = Pick<User, "id" | "name" | "phone">;

/** Socket room key uses the logged-in User id, not always Agent.id. */
export const getAgentSocketUserId = (agent: {
  id: string;
  userId: string | null;
}) => agent.userId ?? agent.id;

const defaultUpiForUser = (userId: string) => `agent-${userId.slice(-8)}@upi`;

const linkAgentToUser = async (
  tx: Prisma.TransactionClient,
  agentId: string,
  user: AgentUserPick
) => {
  await tx.$executeRaw`
    UPDATE "Agent"
    SET "userId" = ${user.id}, "name" = ${user.name}, "phone" = ${user.phone}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = ${agentId}
  `;
};

/** Agent float (currentBalance) is separate from User.balance until synced. */
const syncAgentFloatFromUserIfNeeded = async (
  tx: Prisma.TransactionClient,
  userId: string,
  agent: Agent
): Promise<Agent> => {
  if (agent.currentBalance > 0) {
    return agent;
  }

  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { balance: true },
  });

  if (!user || user.balance <= 0) {
    return agent;
  }

  return tx.agent.update({
    where: { id: agent.id },
    data: { currentBalance: user.balance },
  });
};

export const ensureAgentProfileForUser = async (
  user: AgentUserPick,
  tx: Prisma.TransactionClient = prisma
): Promise<Agent> => {
  const userRecord = await tx.user.findUnique({
    where: { id: user.id },
    select: { balance: true },
  });
  const initialFloat = userRecord?.balance ?? 0;

  const byUserId = await tx.agent.findFirst({
    where: { id: user.id },
  });

  if (byUserId) {
    return syncAgentFloatFromUserIfNeeded(tx, user.id, byUserId);
  }

  const byPhone = await tx.agent.findFirst({
    where: { phone: user.phone },
  });

  if (byPhone) {
    if (byPhone.id !== user.id) {
      await linkAgentToUser(tx, byPhone.id, user);
      const updated = await tx.agent.findFirst({ where: { id: byPhone.id } });
      if (!updated) {
        throw new Error("Failed to link agent profile to user");
      }
      return syncAgentFloatFromUserIfNeeded(tx, user.id, updated);
    }

    return syncAgentFloatFromUserIfNeeded(tx, user.id, byPhone);
  }

  const created = await tx.agent.create({
    data: {
      id: user.id,
      name: user.name,
      phone: user.phone,
      upiId: defaultUpiForUser(user.id),
      currentBalance: initialFloat,
      isActive: true,
    },
  });

  await linkAgentToUser(tx, created.id, user);

  const linked = await tx.agent.findFirst({ where: { id: created.id } });
  if (!linked) {
    throw new Error("Failed to create agent profile");
  }

  return syncAgentFloatFromUserIfNeeded(tx, user.id, linked);
};

/** Role changes in User do not remove Agent rows; hide unlinked profiles. */
export const deactivateOrphanedAgentProfiles = async (
  tx: Prisma.TransactionClient = prisma
) => {
  await tx.$executeRaw`
    UPDATE "Agent" AS a
    SET "isActive" = false, "updatedAt" = CURRENT_TIMESTAMP
    WHERE a."isActive" = true
      AND (
        a."userId" IS NULL
        OR EXISTS (
          SELECT 1 FROM "User" AS u
          WHERE u."id" = a."userId" AND u."role" <> 'Agent'
        )
      )
  `;
};

export const resolveAgentForUserId = async (
  userId: string
): Promise<Agent | null> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, phone: true, role: true },
  });

  if (!user || user.role !== Role.Agent) {
    return null;
  }

  const linked = await prisma.agent.findFirst({
    where: {
      OR: [{ id: user.id }, { phone: user.phone }],
    },
  });

  if (linked) {
    if (linked.id !== user.id) {
      return ensureAgentProfileForUser(user);
    }

    return syncAgentFloatFromUserIfNeeded(prisma, user.id, linked);
  }

  return ensureAgentProfileForUser(user);
};

export const fetchAgentPendingRequests = async (agentId: string) => {
  const requests = await prisma.addMoneyRequest.findMany({
    where: { agentId, status: "PENDING" },
    orderBy: { createdAt: "asc" },
    include: {
      user: { select: { id: true, name: true, phone: true } },
    },
  });

  return requests.map(toAgentPendingRequest);
};

export const listActiveAgentsForUsers = async () => {
  await deactivateOrphanedAgentProfiles();

  const agentUsers = await prisma.user.findMany({
    where: { role: Role.Agent },
    select: { id: true, name: true, phone: true },
    orderBy: { name: "asc" },
  });

  const profiles = await Promise.all(
    agentUsers.map((user) => ensureAgentProfileForUser(user))
  );

  return profiles
    .filter((agent) => agent.isActive)
    .map((agent) => ({
      id: agent.id,
      name: agent.name,
      upiId: agent.upiId,
      isActive: agent.isActive,
      isOnline: isAgentUserOnline(getAgentSocketUserId(agent)),
    }));
};
