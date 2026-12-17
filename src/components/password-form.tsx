import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { requestJson } from "../lib/csrf-fetch";
import { MIN_PASSWORD_LENGTH, validatePassword } from "../lib/validation";
import { Notice } from "./feedback";
import { PasswordField } from "./form-field";

type Errors = Partial<
  Record<"currentPassword" | "password" | "confirmPassword", string | undefined>
>;

/** Sets a new password, asking for the current one when the person is already signed in. */
export function PasswordForm({
  endpoint,
  askCurrent = false,
  extraFields,
  onSuccess,
}: {
  endpoint: string;
  askCurrent?: boolean;
  extraFields?: Record<string, string>;
  onSuccess: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const found: Errors = { password: validatePassword(password).error };
    if (askCurrent && !currentPassword) found.currentPassword = "Enter your current password.";
    if (!found.password && password !== confirmPassword) {
      found.confirmPassword = "The passwords do not match.";
    }
    setErrors(found);
    setFormError(null);
    if (Object.values(found).some(Boolean)) return;

    setSaving(true);
    const result = await requestJson(endpoint, {
      method: "POST",
      body: {
        ...extraFields,
        ...(askCurrent ? { currentPassword } : {}),
        password,
        confirmPassword,
      },
      isSignIn: !askCurrent,
    });
    setSaving(false);
    if (!result.ok) {
      setErrors(result.fieldErrors);
      if (Object.keys(result.fieldErrors).length === 0) setFormError(result.error);
      return;
    }
    setCurrentPassword("");
    setPassword("");
    setConfirmPassword("");
    onSuccess();
  };

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate>
      {formError && <Notice>{formError}</Notice>}
      {askCurrent && (
        <PasswordField
          label="Current password"
          autoComplete="current-password"
          required
          maxLength={128}
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
          error={errors.currentPassword}
        />
      )}
      <PasswordField
        label="New password"
        autoComplete="new-password"
        required
        maxLength={128}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={errors.password}
        hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
      />
      <PasswordField
        label="Confirm new password"
        autoComplete="new-password"
        required
        maxLength={128}
        value={confirmPassword}
        onChange={(event) => setConfirmPassword(event.target.value)}
        error={errors.confirmPassword}
      />
      <button
        type="submit"
        disabled={saving}
        className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
      >
        {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        Save new password
      </button>
    </form>
  );
}
