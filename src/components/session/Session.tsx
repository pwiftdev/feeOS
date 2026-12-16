"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createApi, errorMessage, type Api, type Flow, type Session } from "@/lib/api";
import {
  connectWallet,
  disconnectWallet,
  signChallenge,
  signTransactions,
  supportsWallet,
  watchAccounts,
  type SolanaAccount,
  type SolanaWallet,
} from "@/lib/wallet";

const REMEMBER = "feeos:wallet";

interface SessionState {
  api: Api | null;
  wallets: SolanaWallet[];
  wallet: SolanaWallet | null;
  account: SolanaAccount | null;
  session: Session | null;
  loading: boolean;
  connecting: boolean;
  connectError: string;
  flow: Flow | null;
  claimable: string | null;
  flowLoading: boolean;
  connect: (wallet: SolanaWallet) => Promise<boolean>;
  signOut: () => Promise<void>;
  refreshFlow: () => Promise<void>;
  sign: (transactions: string[]) => Promise<string[]>;
  openConnect: () => void;
  connectOpen: boolean;
  setConnectOpen: (open: boolean) => void;
}

const Context = createContext<SessionState | null>(null);

export function useSession() {
  const value = useContext(Context);
  if (!value) throw new Error("useSession outside SessionProvider");
  return value;
}

export function SessionProvider({ origin, children }: { origin: string | null; children: ReactNode }) {
  const api = useMemo(() => (origin ? createApi(origin) : null), [origin]);
  const [wallets, setWallets] = useState<SolanaWallet[]>([]);
  const [wallet, setWallet] = useState<SolanaWallet | null>(null);
  const [account, setAccount] = useState<SolanaAccount | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState("");
  const [connectOpen, setConnectOpen] = useState(false);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [claimable, setClaimable] = useState<string | null>(null);
  const [flowLoading, setFlowLoading] = useState(false);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  // Discover Wallet Standard wallets (Phantom, Solflare, Backpack, …).
  useEffect(() => {
    let off: (() => void)[] = [];
    void import("@wallet-standard/app").then(({ getWallets }) => {
      const registry = getWallets();
      const update = () => setWallets(registry.get().filter(supportsWallet));
      update();
      off = [registry.on("register", update), registry.on("unregister", update)];
    });
    return () => off.forEach((f) => f());
  }, []);

  const refreshFlow = useCallback(async () => {
    if (!api || !sessionRef.current) return;
    setFlowLoading(true);
    try {
      const data = await api.flow();
      setFlow(data.flow);
      setClaimable(data.claimableLamports);
    } catch {
      // Shown by the pages that need it.
    } finally {
      setFlowLoading(false);
    }
  }, [api]);

  // Restore an existing session cookie.
  useEffect(() => {
    if (!api) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    api
      .session(controller.signal)
      .then((value) => setSession(value))
      .catch(() => setSession(null))
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api]);

  useEffect(() => {
    if (session) void refreshFlow();
    else {
      setFlow(null);
      setClaimable(null);
    }
  }, [session, refreshFlow]);

  // Reconnect the remembered wallet silently so it can sign later.
  useEffect(() => {
    if (wallet || !session || !wallets.length) return;
    const name = localStorage.getItem(REMEMBER);
    const match = wallets.find((w) => w.name === name);
    if (!match) return;
    connectWallet(match, true)
      .then((accounts) => {
        const own = accounts.find((a) => a.address === session.wallet);
        if (own) {
          setWallet(match);
          setAccount(own);
        }
      })
      .catch(() => undefined);
  }, [wallets, wallet, session]);

  // Follow account switches in the wallet.
  useEffect(() => {
    if (!wallet) return;
    return watchAccounts(wallet, (accounts) => {
      const current = sessionRef.current;
      const own = current ? accounts.find((a) => a.address === current.wallet) : accounts[0];
      setAccount(own ?? null);
    });
  }, [wallet]);

  const connect = useCallback(
    async (target: SolanaWallet) => {
      if (!api) return false;
      setConnecting(true);
      setConnectError("");
      try {
        const accounts = await connectWallet(target);
        const chosen = accounts[0];
        setWallet(target);
        setAccount(chosen);
        localStorage.setItem(REMEMBER, target.name);
        if (sessionRef.current?.wallet !== chosen.address) {
          const challenge = await api.challenge(chosen.address);
          const signature = await signChallenge(target, chosen, challenge, window.location.origin);
          const signed = await api.signIn(challenge.challengeId, chosen.address, signature);
          setSession(signed);
        }
        setConnectOpen(false);
        return true;
      } catch (error) {
        console.error("feeOS sign-in failed", error);
        setConnectError(errorMessage(error));
        return false;
      } finally {
        setConnecting(false);
      }
    },
    [api],
  );

  const signOut = useCallback(async () => {
    try {
      await api?.signOut();
    } catch {
      // The cookie may already be gone.
    }
    if (wallet) await disconnectWallet(wallet);
    localStorage.removeItem(REMEMBER);
    setSession(null);
    setWallet(null);
    setAccount(null);
  }, [api, wallet]);

  const sign = useCallback(
    async (transactions: string[]) => {
      if (!wallet || !account || account.address !== sessionRef.current?.wallet) {
        setConnectOpen(true);
        throw Object.assign(new Error("Reconnect your wallet to sign."), { name: "WalletError" });
      }
      return signTransactions(wallet, account, transactions);
    },
    [wallet, account],
  );

  const value: SessionState = {
    api,
    wallets,
    wallet,
    account,
    session,
    loading,
    connecting,
    connectError,
    flow,
    claimable,
    flowLoading,
    connect,
    signOut,
    refreshFlow,
    sign,
    openConnect: () => {
      setConnectError("");
      setConnectOpen(true);
    },
    connectOpen,
    setConnectOpen,
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
