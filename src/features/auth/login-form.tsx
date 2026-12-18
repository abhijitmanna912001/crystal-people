"use client";

import { CircleAlertIcon, EyeIcon, EyeOffIcon } from "lucide-react";
import { unstable_rethrow } from "next/navigation";
import { useId, useRef, useState, useTransition, type ChangeEvent, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { signIn } from "./actions";
import { SERVICE_UNAVAILABLE_MESSAGE } from "./auth-messages";
import {
  validateEmail,
  validateLogin,
  validatePassword,
  type LoginErrors,
} from "./validate-login";

/**
 * The sign-in form. It checks the input in the browser for quick feedback, then
 * sends the email and password to the `signIn` Server Action, which checks them
 * again (the browser is never trusted) and asks Supabase Auth. On success the
 * action redirects to the user's own area; only a failure comes back here.
 *
 * Credentials live only in this component's state and in the one action call.
 * They are never logged, stored or put in a URL.
 *
 * The inputs deliberately have no `name`, and the form has no `action`. If the
 * form were submitted natively before hydration, the browser would still not
 * put the email or password into the URL.
 */
export function LoginForm() {
  const id = useId();
  const emailId = `${id}-email`;
  const emailErrorId = `${id}-email-error`;
  const passwordId = `${id}-password`;
  const passwordErrorId = `${id}-password-error`;

  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<LoginErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const found = validateLogin({ email, password });
    setErrors(found);
    setServerError(null);

    if (found.email || found.password) {
      (found.email ? emailRef : passwordRef).current?.focus();
      return;
    }

    startTransition(async () => {
      try {
        const result = await signIn({ email, password });
        setServerError(result.message);
      } catch (error) {
        // Success never returns a value: the action REDIRECTS, and Next.js
        // delivers that to the caller as a rejection with its redirect error.
        // Let it through so the framework can navigate. Without this, every
        // successful sign-in would flash an error and clear the password first.
        unstable_rethrow(error);
        // Anything else means the request itself failed (offline, server down).
        setServerError(SERVICE_UNAVAILABLE_MESSAGE);
      }
      // A wrong password is retyped, never kept around.
      setPassword("");
      passwordRef.current?.focus();
    });
  }

  // Once a field shows an error, re-check it as the user types so the message
  // goes away as soon as the problem is fixed.
  function handleEmailChange(event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value;
    setEmail(value);
    if (errors.email) setErrors((current) => ({ ...current, email: validateEmail(value) }));
  }

  function handlePasswordChange(event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value;
    setPassword(value);
    if (errors.password) {
      setErrors((current) => ({ ...current, password: validatePassword(value) }));
    }
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      aria-busy={pending ? true : undefined}
      className="flex flex-col gap-5"
    >
      <div className="flex flex-col gap-2">
        <Label htmlFor={emailId}>Email</Label>
        <Input
          ref={emailRef}
          id={emailId}
          type="email"
          inputMode="email"
          autoComplete="username"
          placeholder="you@company.com"
          value={email}
          readOnly={pending}
          onChange={handleEmailChange}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? emailErrorId : undefined}
          className="h-10"
        />
        <FieldError id={emailErrorId} message={errors.email} />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={passwordId}>Password</Label>
        <div className="relative">
          <Input
            ref={passwordRef}
            id={passwordId}
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            value={password}
            readOnly={pending}
            onChange={handlePasswordChange}
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={errors.password ? passwordErrorId : undefined}
            className="h-10 pr-11"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={showPassword ? "Hide password" : "Show password"}
            aria-controls={passwordId}
            onClick={() => setShowPassword((shown) => !shown)}
            className="absolute top-1/2 right-1 -translate-y-1/2"
          >
            {showPassword ? (
              <EyeOffIcon aria-hidden="true" />
            ) : (
              <EyeIcon aria-hidden="true" />
            )}
          </Button>
        </div>
        <FieldError id={passwordErrorId} message={errors.password} />
      </div>

      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? "Signing in…" : "Sign in"}
      </Button>

      {/* Always in the DOM so screen readers announce the text when it appears. */}
      <div role="status" aria-live="polite">
        {serverError ? (
          <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
            <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span>{serverError}</span>
          </p>
        ) : null}
      </div>
    </form>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="flex items-start gap-1.5 text-sm text-destructive">
      <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
    </p>
  );
}
