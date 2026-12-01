import { ForgotPasswordForm } from "@/components/forms";
import { AuthShell } from "./auth-shell";

export function ForgotPasswordView() {
  return (
    <AuthShell
      title={<>Reset your <em className="text-gilt">password</em></>}
      intro="Enter the email address you sign in with and we will send you a link to choose a new password."
      backHref="/login" backLabel="Back to sign in"
    >
      <ForgotPasswordForm />
    </AuthShell>
  );
}
