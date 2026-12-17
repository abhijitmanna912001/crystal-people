import { describe, expect, it } from "vitest";

import {
  EMAIL_INVALID,
  EMAIL_REQUIRED,
  PASSWORD_REQUIRED,
  validateLogin,
} from "./validate-login";

describe("validateLogin", () => {
  it("requires both fields when empty", () => {
    expect(validateLogin({ email: "", password: "" })).toEqual({
      email: EMAIL_REQUIRED,
      password: PASSWORD_REQUIRED,
    });
  });

  it("treats a whitespace-only email as empty", () => {
    expect(validateLogin({ email: "   ", password: "x" })).toEqual({
      email: EMAIL_REQUIRED,
    });
  });

  it.each(["plain", "a@b", "@example.com", "a@.com", "a b@example.com"])(
    "rejects the invalid email %j",
    (email) => {
      expect(validateLogin({ email, password: "x" })).toEqual({
        email: EMAIL_INVALID,
      });
    },
  );

  it.each(["marcus.hale@example.com", "  amara@example.com  ", "a+b@sub.example.org"])(
    "accepts the email %j",
    (email) => {
      expect(validateLogin({ email, password: "x" })).toEqual({});
    },
  );

  it("requires a password but applies no other rule", () => {
    expect(validateLogin({ email: "a@b.co", password: "" })).toEqual({
      password: PASSWORD_REQUIRED,
    });
    expect(validateLogin({ email: "a@b.co", password: "1" })).toEqual({});
    expect(validateLogin({ email: "a@b.co", password: "   " })).toEqual({});
  });
});
