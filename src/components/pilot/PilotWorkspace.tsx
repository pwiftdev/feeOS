"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Card } from "@/components/ui";
import { short } from "@/lib/format";
import {
  createPilotApi,
  PilotApiError,
  pilotErrorMessage,
  type PilotSession,
} from "@/lib/pilot/api";
import { PilotProjects } from "./PilotProjects";
import { PilotSignIn } from "./PilotSignIn";

export function PilotWorkspace({ origin }: { origin: string }) {
  const api = useMemo(() => createPilotApi(origin), [origin]);
  const [session, setSession] = useState<PilotSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");
  const [sessionCheck, setSessionCheck] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    api
      .session(request.signal)
      .then((value) => {
        if (!request.signal.aborted) setSession(value);
      })
      .catch((failure) => {
        if (request.signal.aborted) return;
        if (!(
          failure instanceof PilotApiError &&
          failure.code === "session_required"
        ))
          setError(pilotErrorMessage(failure));
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false);
      });
    return () => request.abort();
  }, [api, sessionCheck]);

  const projectError = useCallback((failure: unknown) => {
    const message = pilotErrorMessage(failure);
    if (
      failure instanceof PilotApiError &&
      failure.code === "session_required"
    ) {
      setSession(null);
      setError(message);
    }
    return message;
  }, []);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setError("");
    try {
      await api.signOut();
      setSession(null);
    } catch (failure) {
      setError(pilotErrorMessage(failure));
    } finally {
      setSigningOut(false);
    }
  }

  if (loading)
    return (
      <p className="mt-7 text-sm text-muted" role="status">
        Checking wallet session…
      </p>
    );

  return (
    <>
      {error && (
        <Card className="mt-5 flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="text-sm text-neg" role="alert">
            {error}
          </p>
          {!session && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setError("");
                setLoading(true);
                setSessionCheck((current) => current + 1);
              }}
            >
              Retry session check
            </Button>
          )}
        </Card>
      )}
      {session ? (
        <>
          <div className="mt-7 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2.5">
            <p className="text-sm text-muted">
              Signed in as{" "}
              <span className="mono font-medium text-fg" title={session.wallet}>
                {short(session.wallet, 8, 6)}
              </span>
            </p>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              loading={signingOut}
              onClick={signOut}
            >
              Sign out
            </Button>
          </div>
          <PilotProjects
            key={session.wallet}
            api={api}
            onError={projectError}
          />
        </>
      ) : (
        <PilotSignIn
          api={api}
          onSignIn={(value) => {
            setError("");
            setSession(value);
          }}
        />
      )}
    </>
  );
}
