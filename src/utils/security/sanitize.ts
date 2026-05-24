const HTML_TAG_PATTERN = /<[^>]*>/g;
const CONTROL_CHARS_PATTERN = /[\u0000-\u001F\u007F]/g;

export const sanitizeString = (value: string): string => {
  return value.replace(HTML_TAG_PATTERN, "").replace(CONTROL_CHARS_PATTERN, "").trim();
};

type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export const sanitizePayload = <T>(input: T): T => {
  if (typeof input === "string") {
    return sanitizeString(input) as T;
  }

  if (Array.isArray(input)) {
    return input.map((item) => sanitizePayload(item)) as T;
  }

  if (input !== null && typeof input === "object") {
    const output: Record<string, JsonValue> = {};

    for (const [key, value] of Object.entries(input)) {
      output[key] = sanitizePayload(value) as JsonValue;
    }

    return output as T;
  }

  return input;
};
