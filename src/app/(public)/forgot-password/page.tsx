import { ForgotPasswordView } from "@/views/auth/forgot-password";

export const metadata = { title: "Reset your password", robots: { index: false, follow: true } };

export default function ForgotPasswordPage() {
  return <ForgotPasswordView />;
}
