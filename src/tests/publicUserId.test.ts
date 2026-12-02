import { describe, expect, it } from "vitest";
import { parsePublicUserId } from "../utils/publicUserId";

describe("numeric account ID", () => {
  it("accepts valid numeric IDs", () => {
    expect(parsePublicUserId("100000")).toBe(100000);
    expect(parsePublicUserId("000123")).toBe(123);
    expect(parsePublicUserId("2147483647")).toBe(2147483647);
  });
  it("rejects invalid or out-of-range IDs", () => {
    for (const input of ["", "0", "-1", "12abc", "1.5", "2147483648"]) {
      expect(parsePublicUserId(input)).toBeNull();
    }
  });
});
