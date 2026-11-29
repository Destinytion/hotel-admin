"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Fingerprint } from "@phosphor-icons/react";
import { authClient } from "@/lib/auth-client";
import { Button, ErrorText } from "@/components/ui";

/*
  Signs in with the phone's or laptop's fingerprint, face or PIN, for anyone
  who added this device in Settings. Free: no SMS; the device checks it.
*/
export function FingerprintButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function go() {
    setPending(true);
    setError("");
    const result = await authClient.signIn.passkey();
    setPending(false);
    if (result?.error) {
      const cancelled = /cancel|abort|not allowed/i.test(result.error.message ?? "");
      setError(
        cancelled
          ? "Fingerprint sign-in was closed. Try again, or use your password."
          : "No fingerprint login is set up on this device yet. Sign in with your password once, then add it in Settings.",
      );
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <Button className="w-full" onClick={go} disabled={pending}>
        <Fingerprint size={18} />
        {pending ? "Waiting for fingerprint" : "Sign in with fingerprint"}
      </Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
