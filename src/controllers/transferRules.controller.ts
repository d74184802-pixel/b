import { Response } from "express";
import { Role } from "@prisma/client";
import type { AuthRequest } from "../middleware/auth.middleware";
import {
  getTransferRules,
  replaceTransferRules,
} from "../services/transfer.service";
import { updateTransferRulesSchema } from "../validators/transfer.validator";

const ROLES: Role[] = [Role.USER, Role.ADMIN, Role.Agent];

export const getAdminTransferRules = async (_req: AuthRequest, res: Response) => {
  try {
    const rules = await getTransferRules();

    return res.json({
      roles: ROLES,
      rules,
      matrix: ROLES.map((performerRole) => ({
        performerRole,
        combinations: ROLES.flatMap((fromRole) =>
          ROLES.map((toRole) => {
            const rule = rules.find(
              (item) =>
                item.performerRole === performerRole &&
                item.fromRole === fromRole &&
                item.toRole === toRole
            );

            return {
              fromRole,
              toRole,
              allowed: rule?.allowed ?? false,
            };
          })
        ),
      })),
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const updateAdminTransferRules = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    const parsed = updateTransferRulesSchema.safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid rules payload",
      });
    }

    const rules = await replaceTransferRules(parsed.data.rules);

    return res.json({
      message: "Transfer access rules updated",
      rules,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("Expected")) {
      return res.status(400).json({ message: error.message });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};
