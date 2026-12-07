import { Suspense } from "react";
import type { Metadata } from "next";
import { SignIn } from "@/components/fest/sign-in";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <Suspense>
      <SignIn />
    </Suspense>
  );
}
