import { Server, Socket } from "socket.io";
import { Role } from "@prisma/client";
import { prisma } from "../config/prisma";
import { verifyAccessToken } from "../utils/security/jwt";
import { getActiveRoundPayload } from "../services/activeRound.service";
import type { Outcome } from "../services/resultQueue.service";

let io: Server;

type SocketUser = {
  userId: string;
  role: Role;
};

export const SOCKET_ROOMS = {
  admin: "admin",
  public: "public",
} as const;

export const initializeSocket = (socketIO: Server) => {
  io = socketIO;

  io.use(async (socket, next) => {
    try {
      const token =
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

      const decoded = verifyAccessToken(token);

      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: { id: true, role: true },
      });

      if (!user || user.role !== decoded.role) {
        return next(new Error("Unauthorized"));
      }

      const socketUser: SocketUser = {
        userId: user.id,
        role: user.role,
      };

      socket.data.user = socketUser;
      socket.join(SOCKET_ROOMS.public);
      socket.join(`user:${user.id}`);

      if (user.role === Role.ADMIN && decoded.adminVerified) {
        socket.join(SOCKET_ROOMS.admin);
      }

      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });

  io.on("connection", (socket: Socket) => {
    socket.emit("round:update", getActiveRoundPayload());

    socket.on("disconnect", () => {
      // connection closed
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
  getIO().to(SOCKET_ROOMS.public).emit("result:published", {
    result: {
      number: result.number,
      colors: result.colors,
    },
  });
};

export const emitAdminQueueUpdated = (payload: {
  current: Outcome;
  nextFive: Outcome[];
}) => {
  getIO().to(SOCKET_ROOMS.admin).emit("admin:queueUpdated", payload);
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
