import { Bet, BetType, User } from "@prisma/client";
import { maskPhone } from "../utils/maskPhone";

export type PublicRoundBet = {
  id: string;
  roundId: string;
  userId: string;
  isMe: boolean;
  isBot?: boolean;
  user: string;
  type: BetType;
  color: string | null;
  number: number | null;
  amount: number;
  createdAt: string;
};

type BetWithUser = Bet & {
  user: Pick<User, "phone">;
};

export const toPublicRoundBet = (
  bet: BetWithUser,
  viewerUserId: string | null
): PublicRoundBet => ({
  id: bet.id,
  roundId: bet.roundId,
  userId: bet.userId,
  isMe: viewerUserId !== null && bet.userId === viewerUserId,
  isBot: false,
  user: maskPhone(bet.user.phone),
  type: bet.type,
  color: bet.color,
  number: bet.number,
  amount: bet.amount,
  createdAt: bet.createdAt.toISOString(),
});
