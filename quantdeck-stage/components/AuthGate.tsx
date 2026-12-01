"use client";

import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { pauseMongoStorageSync, syncMongoStorage } from "@/lib/db";

type Account = { id: string; email: string };
type AuthState = { configured: boolean; user: Account | null };
type MongoAccountUi = { email: string; syncError: string; busy: boolean; signOut: () => void };
const MongoAccountContext = createContext<MongoAccountUi | null>(null);

export function MongoAccountBar() {
  const account = useContext(MongoAccountContext);
  if (!account) return null;
  return <div className="flex h-9 shrink-0 items-center justify-end px-3 sm:px-5">
    <div title={account.syncError || "Saved strategies and chats sync to your MongoDB account."} className="flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1.5 text-xs shadow-sm sm:gap-3 sm:px-4">
      <span className={`h-2 w-2 shrink-0 rounded-full ${account.syncError ? "bg-down" : "bg-up shadow-[0_0_9px_#3fb68b88]"}`} />
      <span className={account.syncError ? "text-down" : "text-up"}>{account.syncError ? "Sync issue" : "MongoDB connected"}</span>
      <span className="hidden h-4 w-px bg-line sm:block" />
      <span className="max-w-40 truncate text-ink sm:max-w-56">{account.email}</span>
      <button type="button" onClick={account.signOut} disabled={account.busy} className="border-l border-line pl-2.5 text-dim transition hover:text-ink disabled:opacity-50 sm:pl-3">Sign out</button>
    </div>
  </div>;
}

function QuantDeckMark() {
  return <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/25 bg-accent/10 text-accent shadow-[0_0_28px_#d9a44122]">
    <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden="true">
      <path d="M5 24V17M12 24V11M19 24V15M26 24V7" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <path d="m4 12 7-5 7 5 9-8" stroke="#3fb68b" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M23 4h4v4" stroke="#3fb68b" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </div>;
}

function MarketIllustration() {
  const candles = [
    [54, 138, 27, 47], [91, 121, 36, 57], [128, 130, 24, 48], [165, 102, 41, 60],
    [202, 112, 31, 53], [239, 83, 46, 69], [276, 92, 30, 54], [313, 63, 42, 67],
    [350, 74, 32, 54], [387, 45, 48, 68], [424, 55, 36, 58], [461, 29, 46, 71],
  ];
  return <div className="relative mx-auto mt-10 w-full max-w-[550px]">
    <div className="absolute -inset-6 rounded-[2rem] bg-[radial-gradient(ellipse_at_center,#3fb68b16,transparent_65%)] blur-2xl" />
    <div className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#111a27]/90 p-4 shadow-2xl shadow-black/25 backdrop-blur">
      <div className="mb-2 flex items-center justify-between">
        <div><div className="text-[10px] font-medium uppercase tracking-[0.2em] text-faint">Strategy replay</div><div className="mt-1 text-sm font-semibold text-ink">Ideas in motion</div></div>
        <span className="flex items-center gap-1.5 rounded-full border border-up/20 bg-up/[0.08] px-2.5 py-1 text-[9px] font-medium text-up"><span className="h-1.5 w-1.5 rounded-full bg-up" /> SIMULATION</span>
      </div>
      <svg viewBox="0 0 510 205" className="h-auto w-full" role="img" aria-label="Illustrative candlestick chart for strategy backtesting">
        <defs>
          <linearGradient id="qd-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3fb68b" stopOpacity=".2" /><stop offset="1" stopColor="#3fb68b" stopOpacity="0" /></linearGradient>
          <linearGradient id="qd-line" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#d9a441" /><stop offset="1" stopColor="#55d4a3" /></linearGradient>
        </defs>
        {[30, 70, 110, 150, 190].map((y) => <line key={`h${y}`} x1="25" y1={y} x2="495" y2={y} stroke="#ffffff" strokeOpacity=".055" />)}
        {[60, 135, 210, 285, 360, 435].map((x) => <line key={`v${x}`} x1={x} y1="20" x2={x} y2="190" stroke="#ffffff" strokeOpacity=".04" />)}
        <path d="M30 154 C72 145 74 137 108 142 S156 123 184 128 S220 105 248 111 S285 87 310 97 S352 70 377 78 S418 44 442 54 S472 31 492 35 L492 190 L30 190Z" fill="url(#qd-area)" />
        {candles.map(([x, y, h, wick], i) => <g key={x} className="qd-candle" style={{ animationDelay: `${i * 55}ms` }}>
          <line x1={x + 9} y1={y - 12} x2={x + 9} y2={y + wick} stroke={i % 4 === 1 ? "#e5675c" : "#3fb68b"} strokeOpacity=".8" strokeWidth="1.5" />
          <rect x={x} y={y} width="18" height={h} rx="2" fill={i % 4 === 1 ? "#e5675c" : "#3fb68b"} fillOpacity=".82" />
        </g>)}
        <path className="qd-chart-line" d="M30 154 C72 145 74 137 108 142 S156 123 184 128 S220 105 248 111 S285 87 310 97 S352 70 377 78 S418 44 442 54 S472 31 492 35" fill="none" stroke="url(#qd-line)" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="492" cy="35" r="4" fill="#55d4a3" /><circle cx="492" cy="35" r="8" fill="#55d4a3" fillOpacity=".18" />
        <text x="30" y="202" fill="#718094" fontSize="9">PAST DATA</text><text x="429" y="202" fill="#718094" fontSize="9">TEST · REVIEW</text>
      </svg>
      <div className="mt-2 flex flex-wrap gap-2">
        <span className="rounded-lg border border-white/[0.07] bg-white/[0.025] px-2.5 py-1.5 text-[9px] text-dim">Build a strategy</span>
        <span className="rounded-lg border border-white/[0.07] bg-white/[0.025] px-2.5 py-1.5 text-[9px] text-dim">Backtest on history</span>
        <span className="rounded-lg border border-white/[0.07] bg-white/[0.025] px-2.5 py-1.5 text-[9px] text-dim">Learn from the run</span>
      </div>
    </div>
    <div className="qd-auth-float absolute -right-3 -top-5 hidden rounded-xl border border-white/10 bg-[#202b39]/95 px-3 py-2 shadow-xl sm:block">
      <div className="text-[9px] uppercase tracking-[0.16em] text-faint">Your next idea</div><div className="mt-1 flex items-center gap-2 text-[11px] font-medium text-ink"><span className="text-accent">✦</span> Ready to explore</div>
    </div>
  </div>;
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [syncError, setSyncError] = useState("");

  useEffect(() => {
    const onSyncError = (event: Event) => setSyncError((event as CustomEvent<string>).detail || "MongoDB sync failed.");
    window.addEventListener("qd:mongo-sync-error", onSyncError);
    return () => window.removeEventListener("qd:mongo-sync-error", onSyncError);
  }, []);

  useEffect(() => {
    let alive = true;
    void fetch("/api/auth/session", { cache: "no-store" }).then(async (response) => {
      const value = await response.json() as { configured?: boolean; authenticated?: boolean; user?: Account | null; error?: string };
      if (!response.ok) throw new Error(value.error ?? "MongoDB connection failed.");
      if (!alive) return;
      if (value.authenticated && value.user) {
        await syncMongoStorage(value.user.id);
        if (alive) setAuth({ configured: true, user: value.user });
      } else setAuth({ configured: Boolean(value.configured), user: null });
    }).catch((cause: unknown) => { if (alive) { setError(cause instanceof Error ? cause.message : "Could not connect to QuantDeck storage."); setAuth({ configured: true, user: null }); } });
    return () => { alive = false; };
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/auth/${mode === "login" ? "login" : "register"}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }),
      });
      const value = await response.json() as { user?: Account; error?: string };
      if (!response.ok || !value.user) throw new Error(value.error ?? "Could not sign in.");
      await syncMongoStorage(value.user.id);
      setAuth({ configured: true, user: value.user });
      setPassword("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not connect to MongoDB."); }
    finally { setBusy(false); }
  };

  const signOut = async () => {
    setBusy(true);
    try { await fetch("/api/auth/logout", { method: "POST" }); }
    finally { pauseMongoStorageSync(); setAuth({ configured: true, user: null }); setBusy(false); }
  };

  if (auth?.user) return <MongoAccountContext.Provider value={{ email: auth.user.email, syncError, busy, signOut: () => void signOut() }}>{children}</MongoAccountContext.Provider>;

  return <main className="relative min-h-dvh overflow-x-hidden bg-[#0d141e] text-ink selection:bg-accent/30">
    <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_18%_20%,#264c4938,transparent_36%),radial-gradient(ellipse_at_82%_12%,#d9a44112,transparent_33%),linear-gradient(145deg,#0d141e_0%,#111b27_55%,#101722_100%)]" />
    <div className="pointer-events-none absolute -left-32 bottom-[-18rem] h-[34rem] w-[34rem] rounded-full border border-white/[0.025]" />
    <div className="pointer-events-none absolute -left-20 bottom-[-16rem] h-[30rem] w-[30rem] rounded-full border border-white/[0.035]" />
    <div className="relative mx-auto flex min-h-dvh w-full max-w-[1440px] flex-col px-5 py-5 sm:px-8 lg:px-12 xl:px-16">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-3"><QuantDeckMark /><div><div className="text-[15px] font-semibold tracking-tight text-ink">QuantDeck</div><div className="text-[9px] uppercase tracking-[0.22em] text-faint">Strategy lab</div></div></div>
        <div className="hidden items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.025] px-3.5 py-2 text-xs text-dim sm:flex"><span className="h-2 w-2 rounded-full bg-up shadow-[0_0_10px_#3fb68b]" /> Built for curious traders</div>
      </header>

      <div className="grid flex-1 items-center gap-12 py-10 lg:grid-cols-2 lg:gap-16 lg:py-8 xl:gap-24">
        <section className="qd-auth-rise mx-auto w-full max-w-2xl lg:mx-0">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-accent/20 bg-accent/[0.06] px-4 py-2 text-[11px] font-medium uppercase tracking-[0.16em] text-accent"><span>✦</span> Think it. Build it. Test it.</div>
          <h1 className="max-w-2xl text-5xl font-semibold leading-[1.06] tracking-[-0.045em] text-ink sm:text-6xl xl:text-7xl">Turn market ideas into <span className="bg-gradient-to-r from-accent via-[#f0c66f] to-up bg-clip-text text-transparent">strategies.</span></h1>
          <p className="mt-6 max-w-xl text-base leading-7 text-dim sm:text-lg sm:leading-8">Explore your trading ideas, backtest them on historical data, and learn what the results say. Your next strategy starts with a question.</p>
          <MarketIllustration />
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-faint"><span className="flex items-center gap-2"><span className="text-up">✓</span> Historical simulations</span><span className="flex items-center gap-2"><span className="text-up">✓</span> No live orders</span><span className="flex items-center gap-2"><span className="text-up">✓</span> Your own workspace</span></div>
        </section>

        <section className="qd-auth-card mx-auto w-full max-w-[500px] lg:mx-0 lg:ml-auto">
          <div className="relative overflow-hidden rounded-3xl border border-white/[0.10] bg-[#192331]/85 p-7 shadow-[0_24px_100px_#0008] backdrop-blur-xl sm:p-9 xl:p-10">
            <div className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-accent/60 to-transparent" />
            <div className="mb-8 flex items-start justify-between"><div><div className="text-xs font-medium uppercase tracking-[0.18em] text-faint">Your strategy workspace</div><h2 className="mt-2 text-3xl font-semibold tracking-tight text-ink">{auth === null ? "Getting things ready" : !auth.configured ? "Connect your database" : mode === "login" ? "Welcome back" : "Let’s get started"}</h2><p className="mt-2 text-sm leading-6 text-dim">{auth === null ? "Connecting securely…" : !auth.configured ? "One quick setup, then your ideas are saved to your account." : mode === "login" ? "Pick up where your last backtest left off." : "Create your account and start exploring strategy ideas."}</p></div><div className="hidden h-11 w-11 items-center justify-center rounded-xl border border-up/20 bg-up/[0.07] text-up sm:flex"><svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg></div></div>
            {auth === null ? <div className="space-y-3"><div className="h-12 animate-pulse rounded-lg bg-white/[0.05]" /><div className="h-12 animate-pulse rounded-lg bg-white/[0.05]" /></div> : !auth.configured ? <div className="space-y-5 text-sm leading-6 text-dim"><div className="rounded-xl border border-accent/20 bg-accent/[0.05] p-4"><p className="font-medium text-ink">Add MongoDB connection settings</p><p className="mt-1">Put these server-only values in <code className="text-accent">.env.local</code>, then restart Next.js:</p></div><pre className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0c131d] p-4 font-mono text-xs leading-7 text-ink">MONGODB_URI=mongodb://127.0.0.1:27017<br />MONGODB_DB=quantdeck</pre><p>Keep your connection URI private. It is only read by the server.</p></div> : <>
              <form onSubmit={(event) => void submit(event)} className="space-y-5">
                <label className="block text-sm font-medium text-dim">Email address<div className="relative mt-2"><svg viewBox="0 0 24 24" className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-faint" fill="none" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2" stroke="currentColor" strokeWidth="1.5" /><path d="m4.5 7 7.5 6 7.5-6" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg><input type="email" autoComplete="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" className="block h-13 w-full border border-white/[0.09] bg-[#0f1722] pl-12 pr-4 text-base text-ink placeholder:text-faint transition focus:border-accent/60 focus:bg-[#111a26]" /></div></label>
                <label className="block text-sm font-medium text-dim">Password<div className="relative mt-2"><svg viewBox="0 0 24 24" className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-faint" fill="none" aria-hidden="true"><rect x="4.5" y="10" width="15" height="10" rx="2" stroke="currentColor" strokeWidth="1.5" /><path d="M8 10V7a4 4 0 1 1 8 0v3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg><input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={mode === "register" ? 10 : 1} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === "register" ? "At least 10 characters" : "Enter your password"} className="block h-13 w-full border border-white/[0.09] bg-[#0f1722] pl-12 pr-4 text-base text-ink placeholder:text-faint transition focus:border-accent/60 focus:bg-[#111a26]" />{mode === "register" && <span className="mt-2 block text-xs text-faint">Use 10 or more characters.</span>}</div></label>
                {error && <p role="alert" className="rounded-lg border border-down/30 bg-down/[0.08] p-3.5 text-sm leading-6 text-[#f08b81]">{error}</p>}
                <button disabled={busy} className="group relative flex h-14 w-full items-center justify-center gap-2 overflow-hidden rounded-lg bg-gradient-to-r from-accent to-[#e9bd5d] text-base font-semibold text-[#151820] shadow-[0_8px_28px_#d9a44125] transition hover:-translate-y-0.5 hover:shadow-[0_10px_32px_#d9a44140] disabled:translate-y-0 disabled:opacity-60"><span className="absolute inset-0 bg-white/0 transition group-hover:bg-white/10" /><span className="relative">{busy ? "Opening your workspace…" : mode === "login" ? "Enter QuantDeck" : "Create my workspace"}</span>{!busy && <span className="relative text-lg transition-transform group-hover:translate-x-1">→</span>}</button>
              </form>
              <div className="my-6 flex items-center gap-3"><span className="h-px flex-1 bg-white/[0.07]"/><span className="text-[10px] uppercase tracking-[0.16em] text-faint">{mode === "login" ? "new around here?" : "already have a workspace?"}</span><span className="h-px flex-1 bg-white/[0.07]"/></div>
              <button type="button" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }} className="w-full rounded-lg border border-white/[0.10] bg-white/[0.025] px-3 py-3 text-sm font-medium text-ink transition hover:border-accent/35 hover:bg-accent/[0.04]">{mode === "login" ? "Create a free account" : "Sign in instead"}</button>
              <p className="mt-6 text-center text-xs leading-5 text-faint">Your strategies and chats sync to your private account.<br />Market candles stay on this device.</p>
            </>}
          </div>
          <p className="mt-4 text-center text-xs tracking-wide text-faint">A place to experiment, learn, and refine your thinking.</p>
        </section>
      </div>
      <footer className="flex items-center justify-between border-t border-white/[0.06] pt-4 text-[11px] text-faint"><span>QuantDeck · Strategy backtesting workspace</span><span className="hidden sm:inline">Historical data in · ideas out</span></footer>
    </div>
  </main>;
}
