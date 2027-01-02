import type { Prisma } from "@prisma/client";
import { z } from "zod";

// Release together with the frontend policy copy and version.
export const POLICY_VERSION = "2027-01-02.1";
export const consentFields = {
  policyAccepted: z.literal(true, { error: "You must accept the Privacy Policy and Terms & Conditions." }),
  policyVersion: z.literal(POLICY_VERSION, { error: "The policy has changed. Refresh and review it before registering." }),
};

export async function recordRegistrationConsent(tx: Prisma.TransactionClient, userId: string) {
  // AuditLog.createdAt is supplied by PostgreSQL.
  await tx.auditLog.create({
    data: {
      userId,
      action: "REGISTRATION_POLICY_ACCEPTED",
      resource: POLICY_VERSION,
      metadata: JSON.stringify({
        policyVersion: POLICY_VERSION,
        acknowledgement: "I have read and agree to the Privacy Policy and Terms & Conditions. I understand that participation in games is at my own risk and accept the applicable terms.",
      }),
    },
  });
}
