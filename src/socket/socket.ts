import { Server, Socket } from "socket.io";
import { Role } from "@prisma/client";
import { prisma } from "../config/prisma";
import {
  fetchAgentPendingRequests,
  getAgentSocketUserId,
  resolveAgentForUserId,
} from "../services/agent.service";
import {
  registerAgentSocket,
  unregisterAgentSocket,
  setAgentPresenceChangeHandler,
} from "../services/agentPresence.service";
import { verifyAccessToken } from "../utils/security/jwt";
import { validateActiveSession } from "../services/authSession.service";
import type { AgentPendingRequestPayload } from "../utils/agentPendingPayload";
import { getActiveRoundPayload } from "../services/activeRound.service";
import { getQueue, type Outcome } from "../services/resultQueue.service";
import { toPublicResult, withOutcomeColors } from "../utils/resultEngine";
import { captureActiveRoundSnapshot } from "../services/activeRound.service";
import { AVIATOR_SOCKET_ROOM } from "./aviatorSocket";
import { getCachedAviatorRound } from "../services/aviator/aviatorCache.service";
import type { PublicRoundBet } from "../services/roundBetsFeed.service";
import { toPublicRound } from "../utils/aviator/aviatorPresentation";

let io: Server;
export const emitRewardSettingsChanged = () => io?.emit("rewards:changed");
const parityRoom = "parity";
const timedRoom = (game: "PARITY" | "SAPRE") => `timed:${game}`;
export const emitParityChange = (kind: "bets" | "control" | "settlement") =>
  io?.to(parityRoom).emit("parity:changed", kind);
export const emitTimedChanged = (
  game: "PARITY" | "SAPRE",
  kind: "bets" | "control" | "settlement"
) => {
  io?.to(timedRoom(game)).emit("timed:changed", { game, kind });
  io?.to(SOCKET_ROOMS.admin).emit("timed:changed", { game, kind });
  if (game === "PARITY") {
    emitParityChange(kind);
  }
};
export const emitTimedResult = (payload: {
  game: "PARITY" | "SAPRE";
  roundId: string;
  resultNumber: number;
  resultColor: string;
  settledAt: string;
}) => {
  io?.to(SOCKET_ROOMS.public).emit("timed:result", payload);
  io?.to(timedRoom(payload.game)).emit("timed:result", payload);
  io?.to(SOCKET_ROOMS.admin).emit("timed:result", payload);
};
export const emitTimedQueueUpdated = (game: "PARITY" | "SAPRE") => {
  io?.to(SOCKET_ROOMS.admin).emit("timed:queueUpdated", {
    game,
    at: new Date().toISOString(),
  });
};
export const emitTimedOrder = (order: {
  id: string;
  game: "PARITY" | "SAPRE";
  roundId: string;
  user: string;
  isMe: false;
  amount: number;
  color: string | null;
  number: number | null;
  status: string;
  createdAt: string;
}) => {
  io?.to(timedRoom(order.game)).emit("timed:order", order);
};

type SocketUser = {
  userId: string;
  role: Role;
};

export const SOCKET_ROOMS = {
  admin: "admin",
  public: "public",
} as const;

const walletRoom = (userId: string) => `wallet:${userId}`;

export const agentRoom = (agentUserId: string) => `agent:${agentUserId}`;

export const initializeSocket = (socketIO: Server) => {
  io = socketIO;



  setAgentPresenceChangeHandler((agentId,isOnline)=>io.to(SOCKET_ROOMS.admin).emit("agents:presence",{agentId,isOnline}));

  io.use(async (socket, next) => {
    try {
      const ticket = socket.handshake.auth?.ticket;
      const token = typeof ticket === "string" ? ticket :
        (socket.handshake.auth?.token as string | undefined) ??
        (typeof socket.handshake.headers.authorization === "string"
          ? socket.handshake.headers.authorization.replace("Bearer ", "")
          : undefined);

      if (!token) {
        socket.data.user = null;
        socket.join(SOCKET_ROOMS.public);
        next();
        return;
      }

      const decoded = verifyAccessToken(token, typeof ticket === "string");
      const session = await validateActiveSession(decoded);

      if (!session.ok) {
        return next(new Error("Unauthorized"));
      }

      const socketUser: SocketUser = {
        userId: session.user.userId,
        role: session.user.role,
      };

      socket.data.user = socketUser;
      socket.join(SOCKET_ROOMS.public);
      socket.join(`user:${session.user.userId}`);
      socket.join(walletRoom(session.user.userId));

      if (session.user.role === Role.ADMIN && session.user.adminVerified) {
        socket.join(SOCKET_ROOMS.admin);
      }

      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });

  io.on("connection", (socket: Socket) => {
    socket.on("parity:join", () => { if (socket.data.user) void socket.join(parityRoom); });
    socket.on("parity:leave", () => { void socket.leave(parityRoom); });
    socket.on("timed:join", (game: unknown) => {
      if (game === "PARITY" || game === "SAPRE") {
        void socket.join(timedRoom(game));
      }
    });
    socket.on("timed:leave", (game: unknown) => {
      if (game === "PARITY" || game === "SAPRE") {
        void socket.leave(timedRoom(game));
      }
    });
    socket.emit("round:update", getActiveRoundPayload());

    socket.on("wallet", () => {
      const user = socket.data.user as SocketUser | null;

      if (user?.userId) {
        socket.join(walletRoom(user.userId));
      }
    });

    socket.on("wallet:join", () => {
      const user = socket.data.user as SocketUser | null;

      if (user?.userId) {
        socket.join(walletRoom(user.userId));
      }
    });

    socket.on("aviator:join", () => {
      socket.join(AVIATOR_SOCKET_ROOM);

      const round = getCachedAviatorRound();

      if (round) {
        socket.emit("aviator:round", toPublicRound(round));
      }
    });

    socket.on("agent:join", async () => {
      const user = socket.data.user as SocketUser | null;

      if (!user?.userId) {
        return;
      }

      if (user.role !== Role.Agent) {
        return;
      }

      const room = agentRoom(user.userId);
      socket.join(room);

      try {
        const agent = await resolveAgentForUserId(user.userId);

        if (!agent) {
          return;
        }

        socket.data.agentProfileId = agent.id;
        registerAgentSocket(getAgentSocketUserId(agent), agent.id, socket.id);

        const pending = await fetchAgentPendingRequests(agent.id);
        socket.emit("agent:pending-sync", pending);
      } catch (error) {
        console.error("agent:join pending sync failed:", error);
      }
    });

    socket.on("disconnect", () => {
      const user = socket.data.user as SocketUser | null;
      const agentProfileId = socket.data.agentProfileId as string | undefined;

      if (user?.role === Role.Agent && agentProfileId) {
        unregisterAgentSocket(user.userId, agentProfileId, socket.id);
      }
    });
  });
};

export const getIO = () => {
  if (!io) {
    throw new Error("Socket.io not initialized");
  }

  return io;
};

export const emitTimerUpdate = (timer: number) => {
  getIO().to(SOCKET_ROOMS.public).emit("timer:update", { timer });
};

export const emitPublishedResult = (result: Outcome) => {
  const round = captureActiveRoundSnapshot();

  getIO().to(SOCKET_ROOMS.public).emit("result:published", {
    roundId: round.roundId,
    roundNumber: round.roundNumber,
    settledAt: new Date().toISOString(),
    result: toPublicResult(result),
  });
};

export const emitResultGenerated = (payload: {
  result: string;
  overridden: boolean;
  overrideReason?: string | null;
}) => {
  getIO().to(SOCKET_ROOMS.public).emit("result:generated", payload);
  getIO().to(SOCKET_ROOMS.admin).emit("result:generated", payload);
};

export const emitPatternChanged = (payload: { family: number; position: number }) => {
  getIO().to(SOCKET_ROOMS.admin).emit("pattern:changed", payload);
};

export const emitAdminQueueUpdated = (payload: {
  current: Outcome;
  nextFive: Outcome[];
}) => {
  getIO().to(SOCKET_ROOMS.admin).emit("admin:queueUpdated", payload);
};

/** Push in-memory queue to admin clients (lock refresh, publish, risk apply). */
export const emitAdminQueueSnapshot = (): void => {
  const queue = getQueue();
  if (queue.length === 0) {
    return;
  }

  emitAdminQueueUpdated({
    current: withOutcomeColors(queue[0]!),
    nextFive: queue.slice(1, 6).map(withOutcomeColors),
  });
};

export const emitProtectionModeAlert = (payload: {
  message: string;
  protectionMode: boolean;
  risk: unknown;
}) => {
  getIO().to(SOCKET_ROOMS.admin).emit("admin:protectionMode", payload);
};

export const emitRoundUpdate = () => {
  getIO().to(SOCKET_ROOMS.public).emit("round:update", getActiveRoundPayload());
};

export const emitRoundBetPlaced = (bet: PublicRoundBet): void => {
  getIO().to(SOCKET_ROOMS.public).emit("round:bet", bet);
};

export const emitAdminBetPlaced = (): void => {
  getIO().to(SOCKET_ROOMS.admin).emit("admin:bet-placed", { at: new Date().toISOString() });
};

export const emitFollowQueueResultChanged = (enabled: boolean): void => {
  getIO().to(SOCKET_ROOMS.admin).emit("admin:followQueueChanged", { enabled });
};

export const emitWalletPaymentEvent = (
  userId: string,
  event: "payment-confirmed" | "payment-rejected" | "payment-expired",
  payload: unknown
) => {
  // Emit to a single room — sockets join both user:* and wallet:*; dual emit duplicates delivery.
  getIO().to(`user:${userId}`).emit(event, payload);
};

export const emitAgentAddMoneyRequest = (
  agentUserId: string,
  payload: AgentPendingRequestPayload
) => {
  getIO().to(agentRoom(agentUserId)).emit("agent:add-money-request", payload);
};

export const resolveAgentUserIdForEmit = async (
  agentId: string
): Promise<string | null> => {
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: { id: true, userId: true },
  });

  if (!agent) {
    return null;
  }

  return getAgentSocketUserId(agent);
};
