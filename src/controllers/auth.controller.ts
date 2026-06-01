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
import { normalizePhone } from "../utils/otp/normalizePhone";
import { getClientIp } from "../utils/security/clientIp";
import { OtpType } from "@prisma/client";
import {
  checkAndActivateReferralCode,
  generateUniqueReferralCode,
  getReferralStatus,
  resolveReferrer,
} from "../services/referral.service";

const registerSchema = z.object({
  name: z.string().min(1, "Name is required"),
  email: z.string().email("Valid email is required"),
  phone: z.string().min(10, "Valid phone is required"),
  password: passwordSchema,
  referralCode: z.string().min(1).optional(),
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

    const { name, email, phone, password, referralCode } = parsed.data;

    const existing = await prisma.user.findFirst({
      where: {
        OR: [{ phone }, { email }],
      },
    });

    if (existing) {
      return res.status(400).json({
        message:
          existing.phone === phone
            ? "Phone number already registered"
            : "Email already registered",
      });
    }

    let referredById: string | null = null;

    try {
      referredById = await resolveReferrer(referralCode);
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === "INVALID_REFERRAL_CODE") {
          return res.status(400).json({ message: "Invalid referral code" });
        }

        if (error.message === "INACTIVE_REFERRAL_CODE") {
          return res.status(400).json({
            message:
              "Referral code is not active yet. Referrer must meet activation requirements first.",
          });
        }
      }

      throw error;
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const userReferralCode = await generateUniqueReferralCode();

    const user = await prisma.user.create({
      data: {
        name,
        email,
        phone,
        password: hashedPassword,
        balance: 0,
        referralCode: userReferralCode,
        referralCodeActive: false,
        referredById,
      },
    });

    return res.status(201).json({
      ...sanitizeUser(user),
      message:
        "Registration successful. Referral code activates after balance reaches 100 or first bet above 100.",
    });
  } catch {
    return res.status(500).json({ message: "Server Error" });
  }
};

export const login = async (req: Request, res: Response) => {
  try {
    const { phone, password } = req.body;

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

    res.json({
      token,
      user: sanitizeUser(user),
      ...(isAdmin
        ? {
            requiresAdminPasscode: true,
            adminVerified: false,
          }
        : {}),
    });
  } catch {
    res.status(500).json({ message: "Server Error" });
  }
};

export const logout = async (req: AuthRequest, res: Response) => {
  if (!req.user?.userId) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  await revokeUserSession(req.user.userId);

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

    const isValid = await verifyAdminPasscode(parsed.data.passcode);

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
      token,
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
