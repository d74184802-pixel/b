import { assignedSuperAdmin, verifySuperPasscode } from "../services/superAdmin.service";
import { setWalletMovement } from "../services/walletMovement.service";
import { consentFields, recordRegistrationConsent } from "../services/registrationConsent";
import { identify } from "../services/rewards";
import { deliverToken, clearBrowserSession } from "../utils/security/browserSession";
import { Request, Response } from "express";
import bcrypt from "bcrypt";
import { Role } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import type { AuthRequest } from "../middleware/auth.middleware";
import {
  issueUserAccessToken,
  reissueAdminVerifiedToken,
  revokeUserSession,
} from "../services/authSession.service";
import { verifyAdminPasscode } from "../services/adminPasscode.service";
import { passwordSchema } from "../utils/security/password";
import { logAudit, logLoginAttempt } from "../services/audit.service";
import { clearOtpSendCooldown } from "../services/otp.service";
import { buildOtpOnlyEmail } from "../utils/otp/otpOnlyUser";
import { normalizePhone, InvalidPhoneError } from "../utils/otp/normalizePhone";
import { getClientIp } from "../utils/security/clientIp";
import { OtpType } from "@prisma/client";
import {
  generateUniqueReferralCode,
  getReferralStatus,
  getSignupBalanceForReferral,
  REFERRAL_SIGNUP_BONUS,
  resolveReferrer,
} from "../services/referral.service";

const phoneSchema = z
  .string()
  .min(10, "Valid phone is required")
  .transform((value) => normalizePhone(value));

const registerSchema = z.object({
  ...consentFields,
  name: z.string().min(1, "Name is required"),
  phone: phoneSchema,
  password: passwordSchema,
  referralCode: z.string().trim().min(1, "Referral code is required"),
});

const loginSchema = z.object({
  phone: phoneSchema,
  password: z.string().min(1, "Password is required"),
});

const sanitizeUser = <T extends { password: string }>(user: T) => {
  const { password, ...safeUser } = user;
  return safeUser;
};

export const register = async (req: Request, res: Response) => {
  try {
    const parsed = registerSchema.safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const { name, phone, password, referralCode } = parsed.data;

    const existing = await prisma.user.findUnique({ where: { phone } });

    if (existing) {
      return res.status(400).json({ message: "Phone number already registered" });
    }

    let referredById: string | null = null;

    try {
      referredById = await resolveReferrer(referralCode);
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === "INVALID_REFERRAL_CODE") {
          return res.status(400).json({ message: "Invalid referral code" });
        }

      }

      throw error;
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const userReferralCode = await generateUniqueReferralCode();

    const user = await prisma.$transaction(async (tx) => {
      if (referredById) await setWalletMovement(tx, "SIGNUP_REFERRAL_REWARD", referredById);
      const created = await tx.user.create({
        data: {
          name,
          email: buildOtpOnlyEmail(phone),
          phone,
          password: hashedPassword,
          balance: getSignupBalanceForReferral(referredById),
          referralCode: userReferralCode,
          referralCodeActive: true,
          referredById,
          referralRewardPending: Boolean(referredById),
          isPhoneVerified: true,
        },
      });

      await identify(tx,created.id,req);
      await recordRegistrationConsent(tx, created.id);
      return created;
    });

    const token = await issueUserAccessToken({
      userId: user.id,
      role: user.role,
    });

    return res.status(201).json({
      token: deliverToken(req, res, token),
      user: sanitizeUser(user),
      message: referredById
        ? `Registration successful. You received ₹${REFERRAL_SIGNUP_BONUS} referral bonus.`
        : "Registration successful.",
      referralBonus: referredById ? REFERRAL_SIGNUP_BONUS : 0,
    });
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      return res.status(400).json({ message: "Enter a valid 10 digit phone number" });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const login = async (req: Request, res: Response) => {
  try {
    const parsed = loginSchema.safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const { phone, password } = parsed.data;

    const user = await prisma.user.findUnique({
      where: { phone },
    });

    if (!user) {
      await logLoginAttempt(req, phone, false);
      return res.status(400).json({
        message: "Invalid credentials",
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      await logLoginAttempt(req, phone, false);
      return res.status(400).json({
        message: "Invalid credentials",
      });
    }

    const isAdmin = user.role === Role.ADMIN;

    const token = await issueUserAccessToken({
      userId: user.id,
      role: user.role,
      adminVerified: isAdmin ? false : undefined,
    });

    await logLoginAttempt(req, phone, true, user.id);
    await identify(prisma,user.id,req);

    res.json({
      token: deliverToken(req, res, token),
      user: sanitizeUser(user),
      ...(isAdmin
        ? {
            requiresAdminPasscode: true,
            adminVerified: false,
          }
        : {}),
    });
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      return res.status(400).json({ message: "Enter a valid 10 digit phone number" });
    }

    res.status(500).json({ message: "Server Error" });
  }
};

export const logout = async (req: AuthRequest, res: Response) => {
  if (!req.user?.userId) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  await revokeUserSession(req.user.userId);
  clearBrowserSession(res);

  const user = await prisma.user.findUnique({
    where: { id: req.user.userId },
    select: { phone: true },
  });

  if (user?.phone) {
    try {
      const phone = normalizePhone(user.phone);
      const ip = getClientIp(req);
      await clearOtpSendCooldown(phone, OtpType.LOGIN);
    } catch {
      // Logout succeeds even if cooldown cleanup fails.
    }
  }

  return res.json({
    message: "Logged out successfully",
  });
};

export const getMe = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({
        message: "Unauthorized",
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        referredBy: {
          select: { id: true, name: true, referralCode: true },
        },
      },
    });

    if (!user) {
      return res.status(404).json({
        message: "User not found",
      });
    }

    res.json({
      ...sanitizeUser(user),
      ...(user.role === Role.ADMIN
        ? {
            adminVerified: req.user?.adminVerified === true,
            requiresAdminPasscode: req.user?.adminVerified !== true,
          }
        : {}),
    });
  } catch {
    res.status(500).json({ message: "Server Error" });
  }
};

const verifyAdminPasscodeSchema = z.object({
  passcode: z
    .string()
    .min(4, "Passcode is required")
    .max(12, "Passcode is too long"),
});

export const verifyAdminPasscodeHandler = async (
  req: AuthRequest,
  res: Response
) => {
  try {
    if (!req.user?.userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    if (req.user.role !== Role.ADMIN) {
      return res.status(403).json({ message: "Admin only" });
    }

    const parsed = verifyAdminPasscodeSchema.safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid passcode",
      });
    }

    const elevated = await assignedSuperAdmin(req.user.userId);
    const isValid = elevated ? verifySuperPasscode(parsed.data.passcode) : await verifyAdminPasscode(parsed.data.passcode);

    if (!isValid) {
      await logLoginAttempt(req, "admin-passcode", false, req.user.userId);
      return res.status(401).json({ message: "Invalid admin passcode" });
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
    });

    if (!user || user.role !== Role.ADMIN) {
      return res.status(403).json({ message: "Admin only" });
    }

    const token = await reissueAdminVerifiedToken({
      superVerified: elevated,
      userId: user.id,
      role: user.role,
    });

    if (!token) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    await logAudit({
      req,
      userId: user.id,
      role: user.role,
      action: "ADMIN_PASSCODE_VERIFIED",
      resource: "auth",
    });

    return res.json({
      message: "Admin verification successful",
      token: deliverToken(req, res, token),
      adminVerified: true,
      user: sanitizeUser(user),
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const getReferralInfo = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const status = await getReferralStatus(userId);

    if (!status) {
      return res.status(404).json({ message: "User not found" });
    }

    return res.json(status);
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};
