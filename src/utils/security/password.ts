import { z } from "zod";

export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password is too long")
  .regex(/[a-z]/, "Password must include a lowercase letter")
  .regex(/[A-Z]/, "Password must include an uppercase letter")
  .regex(/[0-9]/, "Password must include a number")
  .regex(/[^A-Za-z0-9]/, "Password must include a special character");

export const validatePassword = (password: string): string | null => {
  const result = passwordSchema.safeParse(password);

  if (!result.success) {
    return result.error.issues[0]?.message ?? "Weak password";
  }

  return null;
};
