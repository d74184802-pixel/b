import { Role, User } from "@prisma/client";
import { prisma } from "../config/prisma";

export class TransferForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransferForbiddenError";
  }
}

const ALL_ROLES: Role[] = [Role.USER, Role.ADMIN, Role.Agent];

type RuleInput = {
  performerRole: Role;
  fromRole: Role;
  toRole: Role;
  allowed: boolean;
};

const buildDefaultRules = (): RuleInput[] => {
  const rules: RuleInput[] = [];

  for (const fromRole of ALL_ROLES) {
    for (const toRole of ALL_ROLES) {
      rules.push({
        performerRole: Role.ADMIN,
        fromRole,
        toRole,
        allowed: true,
      });
    }
  }

  for (const fromRole of ALL_ROLES) {
    for (const toRole of ALL_ROLES) {
      rules.push({
        performerRole: Role.Agent,
        fromRole,
        toRole,
        allowed: fromRole === Role.USER && toRole === Role.USER,
      });
    }
  }

  for (const fromRole of ALL_ROLES) {
    for (const toRole of ALL_ROLES) {
      rules.push({
        performerRole: Role.USER,
        fromRole,
        toRole,
        allowed: false,
      });
    }
  }

  return rules;
};

export const ensureTransferRulesSeeded = async () => {
  const count = await prisma.transferAccessRule.count();

  if (count > 0) {
    return;
  }

  await prisma.transferAccessRule.createMany({
    data: buildDefaultRules(),
  });
};

export const getTransferRules = async () => {
  await ensureTransferRulesSeeded();

  return prisma.transferAccessRule.findMany({
    orderBy: [
      { performerRole: "asc" },
      { fromRole: "asc" },
      { toRole: "asc" },
    ],
  });
};

export const canRolePerformTransfers = async (performerRole: Role) => {
  const rules = await getTransferRules();

  return rules.some(
    (rule) => rule.performerRole === performerRole && rule.allowed
  );
};

export const assertTransferAllowed = async (
  performerRole: Role,
  fromUser: Pick<User, "id" | "role">,
  toUser: Pick<User, "id" | "role">
) => {
  if (fromUser.id === toUser.id) {
    throw new TransferForbiddenError("Cannot transfer to the same account");
  }

  const rules = await getTransferRules();

  const match = rules.find(
    (rule) =>
      rule.performerRole === performerRole &&
      rule.fromRole === fromUser.role &&
      rule.toRole === toUser.role &&
      rule.allowed
  );

  if (!match) {
    throw new TransferForbiddenError(
      "Transfer not allowed for this role combination"
    );
  }
};

export const getAllowedRolePairsForPerformer = async (performerRole: Role) => {
  const rules = await getTransferRules();

  return rules
    .filter((rule) => rule.performerRole === performerRole && rule.allowed)
    .map((rule) => ({
      fromRole: rule.fromRole,
      toRole: rule.toRole,
    }));
};

export const replaceTransferRules = async (rules: RuleInput[]) => {
  const expectedCount = ALL_ROLES.length ** 3;

  if (rules.length !== expectedCount) {
    throw new Error(`Expected ${expectedCount} rules in the matrix`);
  }

  await prisma.$transaction([
    prisma.transferAccessRule.deleteMany(),
    prisma.transferAccessRule.createMany({ data: rules }),
  ]);

  return getTransferRules();
};
