import { Response } from "express";
import bcrypt from "bcrypt";
import { OtpType, Role } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import type { AuthRequest } from "../middleware/auth.middleware";
import { issueUserAccessToken } from "../services/authSession.service";
import { passwordSchema } from "../utils/security/password";
import { buildOtpOnlyEmail, hashOtpOnlyPassword } from "../utils/otp/otpOnlyUser";
import { logLoginAttempt } from "../services/audit.service";
import {
  generateUniqueReferralCode,
  getSignupBalanceForReferral,
  REFERRAL_SIGNUP_BONUS,
  REFERRAL_REFERRER_BONUS,
  resolveReferrer,
} from "../services/referral.service";
import {
  clearOtpSendCooldown,
  consumeVerifiedSession,
  OtpCooldownError,
  OtpVerificationError,
  sendOtpSession,
  verifyOtpSession,
} from "../services/otp.service";
import { normalizePhone, InvalidPhoneError } from "../utils/otp/normalizePhone";
import { verifyOtpActionToken } from "../utils/otp/otpActionToken";
import { getClientIp } from "../utils/security/clientIp";
import { Fast2SmsError } from "../services/fast2sms.service";

const phoneSchema = z
  .string()
  .min(10, "Valid phone is required")
  .transform((value) => normalizePhone(value));

const otpSchema = z.string().regex(/^\d{4,6}$/, "Enter a valid OTP");

const sanitizeUser = <T extends { password: string }>(user: T) => {
  const { password, ...safeUser } = user;
  return safeUser;
};

const respondCooldown = (res: Response, error: OtpCooldownError) => {
  return res.status(429).json({
    success: false,
    remainingSeconds: error.remainingSeconds,
    message: "Please wait before requesting another OTP.",
  });
};

const handleOtpSendFailure = (res: Response, error: unknown) => {
  if (error instanceof InvalidPhoneError) {
    return res.status(400).json({ message: "Enter a valid 10 digit phone number" });
  }

  if (error instanceof OtpCooldownError) {
    return respondCooldown(res, error);
  }

  if (error instanceof Fast2SmsError) {
    if (error.isAuthError) {
      console.error("[OTP] Fast2SMS authentication failed — check authorization key in fast2sms.service.ts");
      return res.status(503).json({
        message:
          process.env.NODE_ENV === "production"
            ? "Unable to send OTP right now. Please try again later."
            : "SMS provider rejected the API key. Update FAST2SMS_AUTHORIZATION_KEY in src/services/fast2sms.service.ts.",
      });
    }

    if (error.isSenderError) {
      console.error(
        `[OTP] Fast2SMS invalid sender — FAST2SMS_SENDER_ID="${process.env.FAST2SMS_SENDER_ID ?? "WMNSE"}" is not approved on this account. Use an approved DLT Sender ID from the Fast2SMS dashboard.`
      );
      return res.status(503).json({
        message:
          process.env.NODE_ENV === "production"
            ? "Unable to send OTP right now. Please try again later."
            : `Invalid sender ID "${process.env.FAST2SMS_SENDER_ID ?? "WMNSE"}". Set FAST2SMS_SENDER_ID in .env to your approved DLT sender (Fast2SMS → DLT Manager).`,
      });
    }

    if (error.isTemplateError) {
      console.error(
        `[OTP] Fast2SMS invalid DLT template — check FAST2SMS_DLT_MESSAGE_ID="${process.env.FAST2SMS_DLT_MESSAGE_ID ?? "62"}" matches an approved template on this account.`
      );
      return res.status(503).json({
        message:
          process.env.NODE_ENV === "production"
            ? "Unable to send OTP right now. Please try again later."
            : `Invalid DLT template ID. Set FAST2SMS_DLT_MESSAGE_ID in .env to your approved template ID (Fast2SMS → DLT Manager).`,
      });
    }

    return res.status(400).json({ message: error.message });
  }

  return res.status(500).json({ message: "Failed to send OTP" });
};

const registrationDataSchema = z.object({
  name: z.string().min(1, "Name is required"),
  phone: phoneSchema,
  referralCode: z.string().min(1).optional(),
});

export const sendRegistrationOtp = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z.object({ phone: phoneSchema }).safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid phone number",
      });
    }

    const phone = parsed.data.phone;

    const existing = await prisma.user.findUnique({ where: { phone } });

    if (existing) {
      return res.status(400).json({ message: "Phone number already registered" });
    }

    const result = await sendOtpSession({
      phone,
      otpType: OtpType.REGISTRATION,
      ip: getClientIp(req),
    });

    return res.json({ success: true, ...result });
  } catch (error) {
    return handleOtpSendFailure(res, error);
  }
};

export const verifyRegistrationOtp = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = registrationDataSchema
      .extend({ otp: otpSchema })
      .safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const { name, phone, referralCode, otp } = parsed.data;

    const existing = await prisma.user.findUnique({ where: { phone } });

    if (existing) {
      return res.status(400).json({ message: "Phone number already registered" });
    }

    const verification = await verifyOtpSession({
      phone,
      otp,
      otpType: OtpType.REGISTRATION,
      ip: getClientIp(req),
    });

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

    const hashedPassword = await hashOtpOnlyPassword();
    const userReferralCode = await generateUniqueReferralCode();

    const user = await prisma.$transaction(async (tx) => {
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
          isPhoneVerified: true,
        },
      });

      if (referredById) {
        await tx.user.update({
          where: { id: referredById },
          data: { balance: { increment: REFERRAL_REFERRER_BONUS } },
        });
      }

      return created;
    });

    await consumeVerifiedSession(verification.sessionId, OtpType.REGISTRATION);

    await clearOtpSendCooldown(phone, OtpType.REGISTRATION);
    await clearOtpSendCooldown(phone, OtpType.LOGIN);

    const token = await issueUserAccessToken({
      userId: user.id,
      role: user.role,
    });

    return res.status(201).json({
      token,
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

    if (error instanceof OtpVerificationError) {
      return res.status(400).json({ message: error.message });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const sendLoginOtp = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z.object({ phone: phoneSchema }).safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid phone number",
      });
    }

    const { phone } = parsed.data;

    const user = await prisma.user.findUnique({ where: { phone } });

    if (!user) {
      await logLoginAttempt(req, phone, false);
      return res.status(400).json({ message: "Phone number not registered" });
    }

    const result = await sendOtpSession({
      phone,
      otpType: OtpType.LOGIN,
      ip: getClientIp(req),
      metadata: { userId: user.id },
    });

    return res.json({ success: true, ...result });
  } catch (error) {
    return handleOtpSendFailure(res, error);
  }
};

export const verifyLoginOtp = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z
      .object({
        phone: phoneSchema,
        otp: otpSchema,
      })
      .safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const { phone, otp } = parsed.data;

    const user = await prisma.user.findUnique({ where: { phone } });

    if (!user) {
      return res.status(400).json({ message: "Invalid credentials" });
    }

    const clientIp = getClientIp(req);

    const verification = await verifyOtpSession({
      phone,
      otp,
      otpType: OtpType.LOGIN,
      ip: clientIp,
    });

    if (verification.userId && verification.userId !== user.id) {
      return res.status(400).json({ message: "Invalid OTP session" });
    }

    await consumeVerifiedSession(verification.sessionId, OtpType.LOGIN);
    await clearOtpSendCooldown(phone, OtpType.LOGIN);

    const loggedInUser = await prisma.user.update({
      where: { id: user.id },
      data: { isPhoneVerified: true },
    });

    const isAdmin = loggedInUser.role === Role.ADMIN;

    const token = await issueUserAccessToken({
      userId: loggedInUser.id,
      role: loggedInUser.role,
      adminVerified: isAdmin ? false : undefined,
    });

    await logLoginAttempt(req, phone, true, loggedInUser.id);

    return res.json({
      token,
      user: sanitizeUser(loggedInUser),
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

    if (error instanceof OtpVerificationError) {
      return res.status(400).json({ message: error.message });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const sendForgotPasswordOtp = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z.object({ phone: phoneSchema }).safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid phone number",
      });
    }

    const phone = parsed.data.phone;

    const user = await prisma.user.findUnique({ where: { phone } });

    if (!user) {
      return res.json({
        success: true,
        message: "If the phone number is registered, an OTP has been sent.",
      });
    }

    const result = await sendOtpSession({
      phone,
      otpType: OtpType.FORGOT_PASSWORD,
      ip: getClientIp(req),
      metadata: { userId: user.id },
    });

    return res.json({
      success: true,
      ...result,
      message: "If the phone number is registered, an OTP has been sent.",
    });
  } catch (error) {
    return handleOtpSendFailure(res, error);
  }
};

export const verifyForgotPasswordOtp = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z
      .object({
        phone: phoneSchema,
        otp: otpSchema,
      })
      .safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const { phone, otp } = parsed.data;

    const user = await prisma.user.findUnique({ where: { phone } });

    if (!user) {
      return res.status(400).json({ message: "Invalid OTP. Please try again." });
    }

    const verification = await verifyOtpSession({
      phone,
      otp,
      otpType: OtpType.FORGOT_PASSWORD,
    });

    return res.json({
      success: true,
      message: "OTP verified",
      otpActionToken: verification.otpActionToken,
    });
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      return res.status(400).json({ message: "Enter a valid 10 digit phone number" });
    }

    if (error instanceof OtpVerificationError) {
      return res.status(400).json({ message: error.message });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const resetPassword = async (req: AuthRequest, res: Response) => {
  try {
    const parsed = z
      .object({
        phone: phoneSchema,
        otpActionToken: z.string().min(1, "OTP verification required"),
        newPassword: passwordSchema,
      })
      .safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const { phone, otpActionToken, newPassword } = parsed.data;

    const tokenPayload = verifyOtpActionToken(
      otpActionToken,
      OtpType.FORGOT_PASSWORD
    );

    if (tokenPayload.phone !== phone) {
      return res.status(400).json({ message: "Invalid password reset session" });
    }

    const user = await prisma.user.findUnique({ where: { phone } });

    if (!user) {
      return res.status(400).json({ message: "Invalid password reset session" });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await prisma.user.update({
      where: { id: user.id },
      data: { password: hashedPassword },
    });

    await consumeVerifiedSession(tokenPayload.sessionId, OtpType.FORGOT_PASSWORD);

    return res.json({ success: true, message: "Password reset successful" });
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      return res.status(400).json({ message: "Enter a valid 10 digit phone number" });
    }

    return res.status(400).json({ message: "Invalid or expired OTP verification" });
  }
};

export const sendBankVerificationOtp = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true },
    });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const forceNew = req.body?.forceNew === true;

    const result = await sendOtpSession({
      phone: user.phone,
      otpType: OtpType.BANK_VERIFICATION,
      ip: getClientIp(req),
      metadata: { userId },
      forceNew,
    });

    return res.json({ success: true, ...result });
  } catch (error) {
    return handleOtpSendFailure(res, error);
  }
};

export const verifyBankVerificationOtp = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true },
    });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const parsed = z.object({ otp: otpSchema }).safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid OTP",
      });
    }

    const verification = await verifyOtpSession({
      phone: user.phone,
      otp: parsed.data.otp,
      otpType: OtpType.BANK_VERIFICATION,
    });

    if (verification.userId && verification.userId !== userId) {
      return res.status(400).json({ message: "Invalid OTP session" });
    }

    return res.json({
      success: true,
      message: "OTP verified",
      otpActionToken: verification.otpActionToken,
    });
  } catch (error) {
    if (error instanceof OtpVerificationError) {
      return res.status(400).json({ message: error.message });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const sendChangePhoneOtp = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const parsed = z
      .object({
        newPhone: phoneSchema,
      })
      .safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid phone number",
      });
    }

    const newPhone = parsed.data.newPhone;

    const existing = await prisma.user.findUnique({ where: { phone: newPhone } });

    if (existing && existing.id !== userId) {
      return res.status(400).json({ message: "Phone number already in use" });
    }

    const result = await sendOtpSession({
      phone: newPhone,
      otpType: OtpType.CHANGE_PHONE,
      ip: getClientIp(req),
      metadata: { userId, newPhone },
    });

    return res.json({ success: true, ...result });
  } catch (error) {
    return handleOtpSendFailure(res, error);
  }
};

export const verifyChangePhoneOtp = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const parsed = z
      .object({
        newPhone: phoneSchema,
        otp: otpSchema,
      })
      .safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const { newPhone, otp } = parsed.data;

    const existing = await prisma.user.findUnique({ where: { phone: newPhone } });

    if (existing && existing.id !== userId) {
      return res.status(400).json({ message: "Phone number already in use" });
    }

    const verification = await verifyOtpSession({
      phone: newPhone,
      otp,
      otpType: OtpType.CHANGE_PHONE,
    });

    if (verification.userId && verification.userId !== userId) {
      return res.status(400).json({ message: "Invalid OTP session" });
    }

    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        phone: newPhone,
        isPhoneVerified: true,
      },
    });

    await consumeVerifiedSession(verification.sessionId, OtpType.CHANGE_PHONE);

    return res.json({
      success: true,
      message: "Phone number updated",
      user: sanitizeUser(user),
    });
  } catch (error) {
    if (error instanceof InvalidPhoneError) {
      return res.status(400).json({ message: "Enter a valid 10 digit phone number" });
    }

    if (error instanceof OtpVerificationError) {
      return res.status(400).json({ message: error.message });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const sendWalletVerificationOtp = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true },
    });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const forceNew = req.body?.forceNew === true;

    const result = await sendOtpSession({
      phone: user.phone,
      otpType: OtpType.WALLET_VERIFICATION,
      ip: getClientIp(req),
      metadata: { userId },
      forceNew,
    });

    return res.json({ success: true, ...result });
  } catch (error) {
    return handleOtpSendFailure(res, error);
  }
};

export const verifyWalletVerificationOtp = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true },
    });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const parsed = z.object({ otp: otpSchema }).safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid OTP",
      });
    }

    const verification = await verifyOtpSession({
      phone: user.phone,
      otp: parsed.data.otp,
      otpType: OtpType.WALLET_VERIFICATION,
    });

    if (verification.userId && verification.userId !== userId) {
      return res.status(400).json({ message: "Invalid OTP session" });
    }

    return res.json({
      success: true,
      message: "OTP verified",
      otpActionToken: verification.otpActionToken,
    });
  } catch (error) {
    if (error instanceof OtpVerificationError) {
      return res.status(400).json({ message: error.message });
    }

    return res.status(500).json({ message: "Server Error" });
  }
};

export const saveBankDetails = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const parsed = z
      .object({
        otpActionToken: z.string().min(1, "OTP verification required"),
        accountNumber: z.string().trim().optional(),
        ifscCode: z.string().trim().optional(),
        upiId: z.string().trim().min(1, "UPI ID is required"),
        accountHolderName: z.string().optional(),
        bankName: z.string().optional(),
      })
      .superRefine((data, ctx) => {
        if (data.accountNumber && !/^\d{8,18}$/.test(data.accountNumber)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Enter a valid account number (8–18 digits)",
            path: ["accountNumber"],
          });
        }

        if (data.ifscCode && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(data.ifscCode.toUpperCase())) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "Enter a valid IFSC code",
            path: ["ifscCode"],
          });
        }
      })
      .safeParse(req.body);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return res.status(400).json({
        message: issue?.message ?? "Invalid request body",
      });
    }

    const tokenPayload = verifyOtpActionToken(
      parsed.data.otpActionToken,
      OtpType.BANK_VERIFICATION,
      userId
    );

    await consumeVerifiedSession(tokenPayload.sessionId, OtpType.BANK_VERIFICATION);

    return res.json({
      success: true,
      message: "Bank details verified and saved",
      bankDetails: {
        accountNumber: parsed.data.accountNumber ?? null,
        ifscCode: parsed.data.ifscCode?.toUpperCase() ?? null,
        upiId: parsed.data.upiId,
        accountHolderName: parsed.data.accountHolderName ?? null,
        bankName: parsed.data.bankName ?? null,
      },
    });
  } catch {
    return res.status(403).json({ message: "Invalid or expired OTP verification" });
  }
};
