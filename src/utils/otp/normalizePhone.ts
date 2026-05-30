export class InvalidPhoneError extends Error {
  constructor() {
    super("INVALID_PHONE");
  }
}

export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");

  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return digits;
  }

  if (digits.length === 12 && digits.startsWith("91")) {
    const local = digits.slice(2);
    if (local.length === 10 && /^[6-9]/.test(local)) {
      return local;
    }
  }

  if (digits.length === 11 && digits.startsWith("0")) {
    const local = digits.slice(1);
    if (local.length === 10 && /^[6-9]/.test(local)) {
      return local;
    }
  }

  throw new InvalidPhoneError();
}

/** 2Factor expects Indian numbers as 91XXXXXXXXXX (no + prefix). */