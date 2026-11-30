import Link from "next/link";
import { ResetPasswordForm } from "@/components/forms";
import { resetTokenValid } from "@/server/password-reset";
import { AuthShell } from "./auth-shell";

export async function ResetPasswordView({ token }: { token: string }) {
  const valid = await resetTokenValid(token);
  return (
    <AuthShell
      title={<>Choose a new <em className="text-gilt">password</em></>}
      intro={valid ? "Changing your password signs you out on every device." : "This link can no longer be used."}
      backHref="/login" backLabel="Back to sign in"
    >
      {valid ? (
        <ResetPasswordForm token={token} />
      ) : (
        <p className="text-center text-sm leading-6 text-ivory-100">
          Reset links work once and expire after 30 minutes.{" "}
          <Link href="/forgot-password" className="text-gold-300 underline decoration-gold-500/40 underline-offset-2 hover:text-gold-200">
            Ask for a new one
          </Link>
          .
        </p>
      )}
    </AuthShell>
  );
}
