import { ResetPasswordView } from "@/views/auth/reset-password";

// The URL is a one-time secret — never indexed, never sent on as a referrer.
export const metadata = {
  title: "Choose a new password",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ResetPasswordView token={token} />;
}
