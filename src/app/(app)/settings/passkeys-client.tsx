"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

const noSubscribe = () => () => {};
import { Fingerprint, Trash } from "@phosphor-icons/react";
import { authClient } from "@/lib/auth-client";
import { Button, ErrorText } from "@/components/ui";
import { fmtDateLong, toISODate } from "@/lib/format";

type Key = { id: string; name?: string | null; createdAt?: string | Date | null };

/** A name for this device, so the list says "Android phone" rather than a code. */
function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android phone";
  if (/Mac/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows computer";
  return "This device";
}

/*
  Fingerprint or face login for the person signed in. "Add this device" asks
  the phone or laptop for its fingerprint, face or PIN once; after that the
  login page's "Sign in with Face ID or fingerprint" works on it with no password.
  Free: the device's own lock does the checking, no SMS involved.
*/
export function PasskeysClient() {
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  // Old browsers have no fingerprint login at all. Assumed present until the page is in the browser.
  const supported = useSyncExternalStore(noSubscribe, () => "PublicKeyCredential" in window, () => true);

  // Bumped after adding or removing a device, to fetch the list again.
  const [round, setRound] = useState(0);
  const load = useCallback(() => setRound((n) => n + 1), []);

  useEffect(() => {
    let current = true;
    authClient.passkey.listUserPasskeys().then(({ data }) => {
      if (current) setKeys((data as Key[] | null) ?? []);
    });
    return () => {
      current = false;
    };
  }, [round]);

  async function add() {
    setPending(true);
    setError("");
    setNotice("");
    const result = await authClient.passkey.addPasskey({ name: deviceName() });
    setPending(false);
    if (result?.error) {
      // Closing the fingerprint prompt is not a failure worth shouting about.
      const cancelled = /cancel|abort|not allowed/i.test(result.error.message ?? "");
      setError(cancelled ? "Not added: the Face ID or fingerprint prompt was closed." : "This device could not be added. Try again, or use another browser.");
      return;
    }
    setNotice("Added. Next time, tap Sign in with Face ID or fingerprint on the login page.");
    void load();
  }

  async function remove(id: string) {
    setPending(true);
    setError("");
    const result = await authClient.passkey.deletePasskey({ id });
    setPending(false);
    if (result?.error) return setError("It could not be removed. Try again.");
    void load();
  }

  return (
    <section className="border-t border-line px-4 py-5 md:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-body font-semibold text-fg">Face ID or fingerprint login</h2>
          <p className="text-ui text-fg-2">
            Sign in with your phone&rsquo;s fingerprint, face or PIN instead of a password. Add each phone or laptop you use, once.
          </p>
        </div>
        {supported ? (
          <Button variant="primary" onClick={add} disabled={pending}>
            <Fingerprint size={16} />
            {pending ? "Waiting for Face ID or fingerprint" : "Add this device"}
          </Button>
        ) : null}
      </div>

      {!supported ? <p className="mt-3 text-ui text-fg-2">This browser does not support fingerprint login. Use a recent Chrome, Safari or Edge.</p> : null}
      {notice ? (
        <p role="status" className="mt-3 text-ui font-medium text-ok">
          {notice}
        </p>
      ) : null}
      {error ? (
        <div className="mt-3">
          <ErrorText>{error}</ErrorText>
        </div>
      ) : null}

      {keys && keys.length ? (
        <ul data-passkeys className="mt-3 divide-y divide-line rounded-lg border border-line">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center gap-3 px-4 py-2.5">
              <Fingerprint size={18} className="text-fg-3" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-body text-fg">{k.name || "Device"}</p>
                {k.createdAt ? <p className="text-ui text-fg-3">Added {fmtDateLong(toISODate(new Date(k.createdAt)))}</p> : null}
              </div>
              <Button variant="ghost" onClick={() => remove(k.id)} disabled={pending} aria-label={`Remove ${k.name || "this device"}`}>
                <Trash size={16} />
                <span className="hidden sm:inline">Remove</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : keys ? (
        <p className="mt-3 text-ui text-fg-3">No devices added yet.</p>
      ) : null}
    </section>
  );
}
