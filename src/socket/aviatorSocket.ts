import { getIO, SOCKET_ROOMS } from "./socket";
import type {
  PublicAviatorBet,
  PublicAviatorCashout,
  PublicAviatorRound,
} from "../utils/aviator/aviator.types";

export const AVIATOR_SOCKET_ROOM = "aviator";

export const emitAviatorRound = (round: PublicAviatorRound): void => {
  getIO().to(AVIATOR_SOCKET_ROOM).emit("aviator:round", round);
};

export function emitAviatorOrder(bet: PublicAviatorBet, user: string): void {
  getIO().to(AVIATOR_SOCKET_ROOM).emit("aviator:order", {
    id: bet.id, roundId: bet.roundId, slot: bet.slot, amount: bet.amount, user,
  });
}

export const emitAviatorTick = (payload: {
  roundId: string;
  multiplier: number;
  phase?: PublicAviatorRound["phase"];
}): void => {
  getIO().to(AVIATOR_SOCKET_ROOM).emit("aviator:tick", payload);
};

export const emitAviatorCrash = (payload: {
  roundId: string;
  crashPoint: number;
}): void => {
  getIO().to(AVIATOR_SOCKET_ROOM).emit("aviator:crash", payload);
};

export const emitAviatorSettled = (
  userId: string,
  payload: {
    bet: PublicAviatorBet;
    updatedBalance?: number;
    winAmount?: number;
  }
): void => {
  getIO().to(`user:${userId}`).emit("aviator:settled", payload);
};

export const emitAviatorCashout = (item: PublicAviatorCashout): void => {
  getIO().to(AVIATOR_SOCKET_ROOM).emit("aviator:cashout", item);
};

export const emitWalletBalanceUpdate = (
  userId: string,
  balance: number
): void => {
  getIO().to(`user:${userId}`).emit("wallet:update", { balance, updatedBalance: balance });
  getIO().to(SOCKET_ROOMS.public).to(`wallet:${userId}`).emit("wallet:update", {
    balance,
    updatedBalance: balance,
  });
};

export const joinAviatorSocketRoom = (socketId: string): void => {
  const socket = getIO().sockets.sockets.get(socketId);

  if (socket) {
    socket.join(AVIATOR_SOCKET_ROOM);
  }
};
