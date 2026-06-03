export const maskPhone = (phone: string | null | undefined): string => {
  if (!phone) {
    return "***000";
  }

  const digits = phone.replace(/\D/g, "");

  if (digits.length < 3) {
    return "***000";
  }

  return `***${digits.slice(-3)}`;
};
