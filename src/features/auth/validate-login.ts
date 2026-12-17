export type LoginFields = {
  email: string;
  password: string;
};

export type LoginErrors = {
  email?: string;
  password?: string;
};

export const EMAIL_REQUIRED = "Enter your email address.";
export const EMAIL_INVALID = "Enter a valid email address.";
export const PASSWORD_REQUIRED = "Enter your password.";

// Deliberately loose: one "@" with text on both sides and a dot in the domain.
// Real address validation belongs to the future auth provider.
const BASIC_EMAIL = /^\S+@\S+\.\S+$/;

export function validateEmail(email: string): string | undefined {
  const value = email.trim();
  if (value === "") return EMAIL_REQUIRED;
  if (!BASIC_EMAIL.test(value)) return EMAIL_INVALID;
  return undefined;
}

// Required only. Nothing is verified, so there are no strength or length rules,
// and the password is never trimmed.
export function validatePassword(password: string): string | undefined {
  return password === "" ? PASSWORD_REQUIRED : undefined;
}

/** Pure. Returns only the fields that have a problem. */
export function validateLogin({ email, password }: LoginFields): LoginErrors {
  const errors: LoginErrors = {};
  const emailError = validateEmail(email);
  const passwordError = validatePassword(password);
  if (emailError) errors.email = emailError;
  if (passwordError) errors.password = passwordError;
  return errors;
}
