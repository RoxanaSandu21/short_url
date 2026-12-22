import { useEffect, useState } from "react";
import axios from "axios";
import { Link, NavLink, Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import {
  ArrowRight, ArrowUpRight, Check, Copy, ExternalLink, Eye, Link2,
  BarChart3, Globe, LoaderCircle, LogOut, Menu, MousePointerClick, Pencil, QrCode, ShieldCheck, Trash2, TrendingUp, Users, X, Zap
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import {
  deletePendingRequest,
  getCachedLinks,
  isNetworkError,
  listPendingRequests,
  LINKS_UPDATED,
  movePendingScope,
  offlineScopeKey,
  requestPendingSync,
  saveCachedLinks,
  savePendingRequest,
  SYNC_REQUESTED,
  syncPendingRequests,
  updatePendingRequest,
  OFFLINE_DATA_CHANGED
} from "./offline.js";

const API = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const TOKEN_KEY = "shortly-token";

function browserOwnerId() {
  let id = localStorage.getItem("shortly-owner-id");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("shortly-owner-id", id);
  }
  return id;
}

function minLocalDateTime() {
  const date = new Date(Date.now() + 60_000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

async function request(path, options = {}) {
  const token = localStorage.getItem(TOKEN_KEY);
  try {
    const response = await axios.request({
      method: options.method || "GET",
      url: API + path,
      data: options.body ? JSON.parse(options.body) : undefined,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
      }
    });
    if (response.status === 204) return null;
    const payload = response.data || {};
    return payload.success === true && Object.prototype.hasOwnProperty.call(payload, "data")
      ? payload.data
      : payload;
  } catch (axiosError) {
    const message = axiosError.response?.data?.message || axiosError.message || "Request failed.";
    const error = new Error(message);
    error.status = axiosError.response?.status;
    error.code = axiosError.code;
    throw error;
  }
}

const api = {
  register: data => request("/api/auth/register", { method: "POST", body: JSON.stringify(data) }),
  login: data => request("/api/auth/login", { method: "POST", body: JSON.stringify(data) }),
  me: () => request("/api/auth/me"),
  claimLegacy: ownerId => request("/api/links/claim-legacy", { method: "POST", body: JSON.stringify({ ownerId }) }),
  create: data => request("/api/links", { method: "POST", body: JSON.stringify({ ...data, ownerId: browserOwnerId() }) }),
  list: () => request("/api/links?ownerId=" + encodeURIComponent(browserOwnerId())),
  stats: code => request("/api/links/" + encodeURIComponent(code) + "/stats"),
  update: (code, data) => request("/api/links/" + encodeURIComponent(code) + "?ownerId=" + encodeURIComponent(browserOwnerId()), { method: "PUT", body: JSON.stringify({ ...data, ownerId: browserOwnerId() }) }),
  remove: code => request("/api/links/" + encodeURIComponent(code) + "?ownerId=" + encodeURIComponent(browserOwnerId()), { method: "DELETE" }),
  adminOverview: () => request("/api/admin/overview"),
  adminLinks: page => request("/api/admin/links?page=" + page)
};

const navClass = ({ isActive }) =>
  "rounded-full px-4 py-2 text-sm font-semibold " +
  (isActive ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100");

function Nav({ user, onLogout }) {
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-20 border-b border-slate-200/70 bg-white/85 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
        <Link to="/" className="flex items-center gap-2 text-xl font-black tracking-tight">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-indigo-600 text-white"><Link2 size={20}/></span>
          shortly<span className="text-indigo-600">.</span>
        </Link>
        <nav className="hidden items-center gap-2 sm:flex">
          <NavLink to="/" end className={navClass}>Shorten a link</NavLink>
          <NavLink to="/my-links" className={navClass}>My links</NavLink>
          {user?.role === "admin" && <NavLink to="/admin" className={navClass}>Admin dashboard</NavLink>}
        </nav>
        <div className="hidden items-center gap-3 sm:flex">
          {user ? (
            <>
              <span className="max-w-36 truncate text-sm font-medium text-slate-500">Hi, {user.name}</span>
              <button onClick={onLogout} className="inline-flex items-center gap-2 rounded-full border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"><LogOut size={15}/> Log out</button>
            </>
          ) : (
            <>
              <Link to="/login" className="px-3 py-2 text-sm font-semibold text-slate-600 hover:text-indigo-600">Log in</Link>
              <Link to="/register" className="rounded-full bg-indigo-600 px-4 py-2 text-sm font-bold text-white hover:bg-indigo-700">Create account</Link>
            </>
          )}
        </div>
        <button className="p-2 sm:hidden" onClick={() => setOpen(!open)} aria-label="Toggle menu">{open ? <X/> : <Menu/>}</button>
      </div>
      {open && (
        <nav className="flex flex-col gap-2 border-t px-5 py-3 sm:hidden">
          <NavLink onClick={() => setOpen(false)} to="/" end className={navClass}>Shorten a link</NavLink>
          {user ? (
            <>
              <NavLink onClick={() => setOpen(false)} to="/my-links" className={navClass}>My links</NavLink>
              {user.role === "admin" && <NavLink onClick={() => setOpen(false)} to="/admin" className={navClass}>Admin dashboard</NavLink>}
              <button onClick={() => { setOpen(false); onLogout(); }} className="flex items-center gap-2 px-4 py-2 text-left text-sm font-semibold text-slate-600"><LogOut size={15}/> Log out</button>
            </>
          ) : (
            <>
              <NavLink onClick={() => setOpen(false)} to="/login" className={navClass}>Log in</NavLink>
              <NavLink onClick={() => setOpen(false)} to="/register" className={navClass}>Create account</NavLink>
            </>
          )}
        </nav>
      )}
    </header>
  );
}

function Result({ link }) {
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState(false);

  if (link.pending) {
    return (
      <section className="animate-rise rounded-2xl border border-amber-200 bg-amber-50 p-5 sm:p-6">
        <p className="mb-2 text-xs font-bold uppercase tracking-widest text-amber-700">Saved for offline synchronization</p>
        <p className="break-all font-semibold text-slate-800">{link.longUrl}</p>
        <p className="mt-3 text-sm text-amber-800">This request is saved on this device. It does not have a working short URL yet. Shortly will create the real short link when the server is reachable again.</p>
        <p className="mt-3 text-xs text-amber-700">You can see its synchronization status in My links.</p>
      </section>
    );
  }
  async function copy() {
    await navigator.clipboard.writeText(link.shortUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <section className="animate-rise rounded-2xl border border-indigo-100 bg-indigo-50/70 p-5 sm:p-6">
      <p className="mb-2 text-xs font-bold uppercase tracking-widest text-indigo-600">Your shortened link</p>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <a href={link.shortUrl} target="_blank" rel="noreferrer" className="min-w-0 flex-1 break-all text-lg font-bold text-slate-950 hover:text-indigo-700">{link.shortUrl}</a>
        <button onClick={copy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-700">{copied ? <Check size={17}/> : <Copy size={17}/>} {copied ? "Copied!" : "Copy link"}</button>
      </div>
      {link.reused && <p className="mt-3 text-sm text-indigo-700">You already had a short link for this URL, so we reused it.</p>}
      <div className="mt-4 flex gap-5 text-sm">
        <Link to={`/${link.code}/stats`} className="font-semibold text-indigo-700 hover:underline">View statistics ↗</Link>
        <button onClick={() => setQr(!qr)} className="inline-flex items-center gap-1 font-semibold text-slate-600"><QrCode size={16}/>{qr ? "Hide QR code" : "Show QR code"}</button>
      </div>
      {qr && <div className="mt-4 inline-block rounded-xl bg-white p-3"><QRCodeSVG value={link.shortUrl} size={144}/></div>}
    </section>
  );
}

function Home({ user, online }) {
  const [url, setUrl] = useState("");
  const [alias, setAlias] = useState("");
  const [expiry, setExpiry] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    function handleLinksUpdated(event) {
      const match = event.detail?.links?.find(item => item.pendingId === result?.id);
      if (!match) return;
      const { pendingId, ...link } = match;
      setResult(link);
    }

    window.addEventListener(LINKS_UPDATED, handleLinksUpdated);
    return () => window.removeEventListener(LINKS_UPDATED, handleLinksUpdated);
  }, [result?.id]);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setResult(null);
    setBusy(true);
    const requestData = {
      longUrl: url.trim(),
      customAlias: alias.trim() || undefined,
      expiresAt: expiry ? new Date(expiry).toISOString() : null
    };
    try {
      setResult(await api.create(requestData));
    } catch (err) {
      if (isNetworkError(err)) {
        try {
          const pending = await savePendingRequest({
            id: crypto.randomUUID(),
            scopeKey: offlineScopeKey(user),
            ...requestData
          });
          setResult({ pending: true, id: pending.id, longUrl: requestData.longUrl });
          setError("");
        } catch (storageError) {
          setError(storageError.message || "Could not save this request for offline synchronization.");
        }
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <section className="relative overflow-hidden px-5 pb-20 pt-16 sm:pb-28 sm:pt-24">
        <div className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[520px] w-[900px] -translate-x-1/2 rounded-full bg-indigo-100/60 blur-3xl"/>
        <div className="mx-auto max-w-4xl text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-indigo-100 bg-white/80 px-4 py-2 text-xs font-bold text-indigo-700 shadow-sm"><Zap size={14}/> Make every character count</div>
          <h1 className="text-4xl font-black tracking-tight text-slate-950 sm:text-6xl sm:leading-tight">Short links.<br/><span className="text-indigo-600">Big possibilities.</span></h1>
          <p className="mx-auto mt-6 max-w-xl text-base leading-7 text-slate-600 sm:text-lg">Turn long, messy URLs into clean links that are easy to share, track and remember.</p>
          <form onSubmit={submit} className="mx-auto mt-10 max-w-2xl rounded-3xl border border-slate-200 bg-white p-3 text-left shadow-2xl shadow-slate-900/10 sm:p-5">
            <label htmlFor="url" className="mb-2 block text-sm font-semibold text-slate-700">Paste your long URL</label>
            {!online && <p className="mb-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">You're offline. New shortening requests will be saved on this device and synchronized when the server is reachable.</p>}
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 focus-within:border-indigo-400 focus-within:ring-4 focus-within:ring-indigo-100">
                <Link2 size={18} className="shrink-0 text-slate-400"/>
                <input id="url" type="url" required pattern="https?://.+" title="Enter a URL starting with http:// or https://" placeholder="https://example.com/my/very/long/url" value={url} onChange={e => setUrl(e.target.value)} className="h-12 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-slate-400"/>
              </div>
              <button disabled={busy} className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60">{busy ? "Creating..." : "Shorten URL"} <ArrowRight size={17}/></button>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div><label htmlFor="alias" className="mb-1.5 block text-xs font-semibold text-slate-600">Custom alias <span className="font-normal text-slate-400">(optional)</span></label><input id="alias" value={alias} onChange={e => setAlias(e.target.value)} minLength={3} maxLength={30} pattern="(?:[A-Za-z0-9_]|-){3,30}" title="Use 3–30 letters, numbers, hyphens or underscores." placeholder="e.g. campus-2026" className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100 disabled:bg-slate-50"/></div>
              <div><label htmlFor="expiry" className="mb-1.5 block text-xs font-semibold text-slate-600">Expiration date <span className="font-normal text-slate-400">(optional)</span></label><input id="expiry" type="datetime-local" min={minLocalDateTime()} value={expiry} onChange={e => setExpiry(e.target.value)} className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm text-slate-600 outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100 disabled:bg-slate-50"/></div>
            </div>
            {!user && <div className="mt-4 rounded-xl bg-indigo-50 px-4 py-3 text-sm text-indigo-800">You can shorten links without an account. <Link to="/register" className="font-bold underline">Create an account</Link> to sync your links across devices and manage them from your account.</div>}
            {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</p>}
            {result && <div className="mt-5"><Result link={result}/></div>}
            <p className="mt-4 text-center text-xs text-slate-400">Only valid HTTP and HTTPS links are accepted.</p>
          </form>
          <div className="mt-12 flex flex-wrap justify-center gap-7 text-sm text-slate-500"><span className="inline-flex items-center gap-2"><ShieldCheck size={16} className="text-emerald-600"/> Your own private workspace</span><span className="inline-flex items-center gap-2"><Zap size={16} className="text-amber-500"/> Fast redirects</span><span className="inline-flex items-center gap-2"><Link2 size={16} className="text-indigo-600"/> Link analytics</span></div>
        </div>
      </section>
      <section className="border-t bg-white px-5 py-14"><div className="mx-auto grid max-w-5xl gap-8 sm:grid-cols-3">{[["01","Shorten","Create a clean, memorable link in seconds."],["02","Share","Copy your link or share its QR code anywhere."],["03","Track","See how many times your link has been visited."]].map(([number,title,description]) => <div key={number} className="flex gap-4"><span className="text-sm font-bold text-indigo-500">{number}</span><div><h2 className="font-bold">{title}</h2><p className="mt-1 text-sm leading-6 text-slate-500">{description}</p></div></div>)}</div></section>
    </main>
  );
}

function AuthPage({ mode, onAuthenticated }) {
  const navigate = useNavigate();
  const isRegister = mode === "register";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = isRegister
        ? await api.register({ name: name.trim(), email: email.trim(), password })
        : await api.login({ email: email.trim(), password });
      await onAuthenticated(result);
      navigate("/my-links", { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-[75vh] items-center justify-center px-5 py-14">
      <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-7 shadow-xl shadow-slate-900/5 sm:p-9">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-indigo-50 text-indigo-600"><Link2 size={24}/></div>
        <h1 className="mt-5 text-center text-2xl font-black">{isRegister ? "Create your account" : "Welcome back"}</h1>
        <p className="mt-2 text-center text-sm text-slate-500">{isRegister ? "Keep all your short links in one place." : "Log in to manage your short links."}</p>
        <form onSubmit={submit} className="mt-7 space-y-4">
          {isRegister && <div><label htmlFor="name" className="mb-1.5 block text-sm font-semibold text-slate-700">Name</label><input id="name" required minLength={2} maxLength={60} value={name} onChange={e => setName(e.target.value)} autoComplete="name" className="h-12 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"/></div>}
          <div><label htmlFor="email" className="mb-1.5 block text-sm font-semibold text-slate-700">Email address</label><input id="email" type="email" required value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" className="h-12 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"/></div>
          <div><label htmlFor="password" className="mb-1.5 block text-sm font-semibold text-slate-700">Password</label><input id="password" type="password" required minLength={8} maxLength={72} value={password} onChange={e => setPassword(e.target.value)} autoComplete={isRegister ? "new-password" : "current-password"} className="h-12 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"/>{isRegister && <p className="mt-1.5 text-xs text-slate-400">Use at least 8 characters.</p>}</div>
          {error && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}
          <button disabled={busy} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60">{busy ? <LoaderCircle size={17} className="animate-spin"/> : null}{isRegister ? "Create account" : "Log in"}</button>
        </form>
        <p className="mt-6 text-center text-sm text-slate-500">{isRegister ? "Already have an account?" : "Don't have an account?"} <Link to={isRegister ? "/login" : "/register"} className="font-bold text-indigo-600 hover:underline">{isRegister ? "Log in" : "Create one"}</Link></p>
      </section>
    </main>
  );
}

function toLocalDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function EditLink({ item, onSave, onCancel }) {
  const [url, setUrl] = useState(item.longUrl);
  const [alias, setAlias] = useState(item.code);
  const [expiry, setExpiry] = useState(toLocalDateTime(item.expiresAt));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await onSave(item.code, {
        longUrl: url.trim(),
        customAlias: alias.trim(),
        expiresAt: expiry ? new Date(expiry).toISOString() : null
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-4 rounded-2xl border border-indigo-100 bg-indigo-50/50 p-4">
      <div className="grid gap-3">
        <div><label className="mb-1 block text-xs font-bold text-slate-600">Destination URL</label><input type="url" required value={url} onChange={e => setUrl(e.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-indigo-400"/></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="mb-1 block text-xs font-bold text-slate-600">Short link alias</label><input required minLength={3} maxLength={30} pattern="(?:[A-Za-z0-9_]|-){3,30}" title="Use 3–30 letters, numbers, hyphens or underscores." value={alias} onChange={e => setAlias(e.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-indigo-400"/></div>
          <div><label className="mb-1 block text-xs font-bold text-slate-600">Expiration date</label><input type="datetime-local" min={minLocalDateTime()} value={expiry} onChange={e => setExpiry(e.target.value)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-indigo-400"/></div>
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
      <div className="mt-4 flex gap-2"><button disabled={busy} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-60">{busy ? "Saving..." : "Save changes"}</button><button type="button" onClick={onCancel} className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-600">Cancel</button></div>
    </form>
  );
}

function MyLinks({ user, online }) {
  const [links, setLinks] = useState([]);
  const [pending, setPending] = useState([]);
  const [offlineNotice, setOfflineNotice] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [editing, setEditing] = useState("");
  const scopeKey = offlineScopeKey(user);

  useEffect(() => {
    let active = true;
    setLinks([]);
    setPending([]);
    setOfflineNotice(false);

    async function refreshPending() {
      try {
        const records = await listPendingRequests(scopeKey);
        if (active) setPending(records);
      } catch (err) {
        if (active) setError(err.message);
      }
    }

    async function refreshLinks() {
      if (!navigator.onLine) {
        try {
          const cached = await getCachedLinks(scopeKey);
          if (active) {
            setLinks(cached);
            setOfflineNotice(true);
          }
        } catch (err) {
          if (active) setError(err.message);
        }
        if (active) setLoading(false);
        return;
      }

      try {
        const current = await api.list();
        await saveCachedLinks(scopeKey, current);
        if (active) {
          setLinks(current);
          setOfflineNotice(false);
          setError("");
        }
      } catch (err) {
        if (isNetworkError(err)) {
          try {
            const cached = await getCachedLinks(scopeKey);
            if (active) {
              setLinks(cached);
              setOfflineNotice(true);
            }
          } catch (storageError) {
            if (active) setError(storageError.message);
          }
        } else if (active) {
          setError(err.message);
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    async function load() {
      setLoading(true);
      setError("");
      try {
        const [records, cached] = await Promise.all([
          listPendingRequests(scopeKey),
          getCachedLinks(scopeKey)
        ]);
        if (!active) return;
        setPending(records);
        if (!navigator.onLine) {
          setLinks(cached);
          setOfflineNotice(true);
          setLoading(false);
          return;
        }
      } catch (err) {
        if (active) setError(err.message);
      }
      await refreshLinks();
    }

    const handleOfflineData = () => { void refreshPending(); };
    const handleLinksUpdated = () => {
      void refreshPending();
      void refreshLinks();
    };
    const handleOnline = () => { void refreshLinks(); };

    void load();
    window.addEventListener(OFFLINE_DATA_CHANGED, handleOfflineData);
    window.addEventListener(LINKS_UPDATED, handleLinksUpdated);
    window.addEventListener("online", handleOnline);

    return () => {
      active = false;
      window.removeEventListener(OFFLINE_DATA_CHANGED, handleOfflineData);
      window.removeEventListener(LINKS_UPDATED, handleLinksUpdated);
      window.removeEventListener("online", handleOnline);
    };
  }, [scopeKey]);

  async function copy(item) {
    await navigator.clipboard.writeText(item.shortUrl);
    setCopied(item.code);
    setTimeout(() => setCopied(""), 1500);
  }

  async function remove(code) {
    const selected = links.find(item => item.code === code);
    const message = selected?.isShared
      ? "This short link is shared with other users. Deleting it will remove it for everyone who uses it. Continue?"
      : "Delete this short link? This cannot be undone.";
    if (!window.confirm(message)) return;
    try {
      await api.remove(code);
      setLinks(old => old.filter(item => item.code !== code));
    } catch (err) {
      setError(err.message);
    }
  }

  async function save(oldCode, data) {
    const updated = await api.update(oldCode, data);
    setLinks(old => old.map(item => item.code === oldCode ? updated : item));
    setEditing("");
  }

  return (
    <main className="mx-auto min-h-[75vh] max-w-6xl px-5 py-12 sm:py-16">
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div><p className="text-sm font-bold uppercase tracking-widest text-indigo-600">Your workspace</p><h1 className="mt-2 text-3xl font-black sm:text-4xl">My links</h1><p className="mt-2 text-slate-500">{user ? "Your account links and links saved in this browser." : "Links created in this browser. Log in to sync them across devices."}</p></div>
        <Link to="/" className="inline-flex h-11 items-center gap-2 self-start rounded-xl bg-indigo-600 px-5 text-sm font-bold text-white hover:bg-indigo-700"><Link2 size={17}/> Create a link</Link>
      </div>
      {offlineNotice && <p className="mt-6 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">You're offline or the API is unreachable. Showing the links cached on this device. Pending requests will appear separately below.</p>}
      {error && <p className="mt-6 rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error}</p>}
      {pending.length > 0 && (
        <section className="mt-6 overflow-hidden rounded-2xl border border-amber-200 bg-amber-50/60">
          <div className="flex flex-col justify-between gap-3 border-b border-amber-100 px-5 py-4 sm:flex-row sm:items-center sm:px-6">
            <div>
              <h2 className="font-bold text-amber-950">Pending offline requests ({pending.length})</h2>
              <p className="mt-1 text-xs text-amber-800">These URLs do not have working short links yet. They will be created after synchronization succeeds.</p>
            </div>
            <button disabled={!online} onClick={requestPendingSync} className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-900 disabled:opacity-50">Sync now</button>
          </div>
          <div className="divide-y divide-amber-100">
            {pending.map(item => (
              <article key={item.id} className="flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center sm:px-6">
                <div className="min-w-0 flex-1">
                  <p className="break-all text-sm font-semibold text-slate-800">{item.longUrl}</p>
                  <p className="mt-1 text-xs font-semibold text-amber-800">
                    {item.status === "syncing" ? "Synchronizing..." :
                      item.status === "needs-attention" ? "Needs attention" :
                      online ? "Waiting to synchronize" : "Waiting for an internet connection"}
                  </p>
                  {item.lastError && <p className="mt-1 text-xs text-rose-700">{item.lastError}</p>}
                </div>
                <div className="flex shrink-0 gap-2">
                  <button onClick={async () => {
                    await updatePendingRequest(item.id, { status: "pending", lastError: "" });
                    requestPendingSync();
                  }} disabled={!online || item.status === "syncing"} className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-semibold text-amber-900 disabled:opacity-50">Retry</button>
                  <button onClick={() => deletePendingRequest(item.id)} className="rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-semibold text-rose-700">Discard</button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      <section className="mt-9 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? <div className="flex items-center justify-center gap-2 p-16 text-slate-500"><LoaderCircle className="animate-spin"/> Loading links...</div> :
        links.length === 0 ? <div className="px-6 py-20 text-center"><Link2 size={28} className="mx-auto text-indigo-600"/><h2 className="mt-4 font-bold">No links yet</h2><p className="mt-2 text-sm text-slate-500">Your shortened URLs will appear here.</p><Link to="/" className="mt-4 inline-block font-semibold text-indigo-600">Shorten your first URL →</Link></div> :
        <div className="divide-y divide-slate-100">{links.map(item => (
          <article key={item.code} className="p-5 sm:px-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1"><Link to={`/${item.code}/stats`} className="break-all font-bold text-indigo-700 hover:underline">{item.shortUrl}</Link><p className="mt-1 break-all text-sm text-slate-500">{item.longUrl}</p>{item.isShared && <p className="mt-1 text-xs font-semibold text-amber-700">{item.canManage ? "Shared short link · Editing or deleting it affects everyone using this code." : "Shared short link · You can use and copy it, but only its creator can edit or delete it."}</p>}<p className="mt-2 text-xs text-slate-400">{item.clicks} visits · Created {new Date(item.createdAt).toLocaleDateString()}{item.expiresAt ? " · Expires " + new Date(item.expiresAt).toLocaleDateString() : ""}</p></div>
              <div className="flex items-center gap-2">
                <button onClick={() => copy(item)} className="inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-semibold text-slate-600"><Copy size={14}/>{copied === item.code ? "Copied" : "Copy"}</button>
                <Link to={`/${item.code}/stats`} aria-label="Statistics" className="grid h-9 w-9 place-items-center rounded-lg border text-slate-600"><ExternalLink size={15}/></Link>
                {item.canManage && <>
                  <button onClick={() => setEditing(editing === item.code ? "" : item.code)} aria-label="Edit link" className="grid h-9 w-9 place-items-center rounded-lg border text-slate-600 hover:bg-slate-50"><Pencil size={15}/></button>
                  <button onClick={() => remove(item.code)} aria-label="Delete link" className="grid h-9 w-9 place-items-center rounded-lg border border-rose-100 text-rose-500 hover:bg-rose-50"><Trash2 size={15}/></button>
                </>}
              </div>
            </div>
            {editing === item.code && <EditLink item={item} onSave={save} onCancel={() => setEditing("")}/>}
          </article>
        ))}</div>}
      </section>
    </main>
  );
}

function Stats() {
  const { code } = useParams();
  const [link, setLink] = useState(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => { api.stats(code).then(setLink).catch(err => setError(err.message)); }, [code]);

  if (error) return <main className="min-h-[70vh] px-5 py-20 text-center"><h1 className="text-2xl font-black">Link not found</h1><p className="mt-2 text-slate-500">{error}</p><Link to="/" className="mt-6 inline-block font-semibold text-indigo-600">Back to home</Link></main>;
  if (!link) return <main className="flex min-h-[70vh] items-center justify-center gap-2 text-slate-500"><LoaderCircle className="animate-spin"/> Loading statistics...</main>;

  async function copy() {
    await navigator.clipboard.writeText(link.shortUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <main className="mx-auto min-h-[75vh] max-w-4xl px-5 py-12 sm:py-16">
      <Link to="/my-links" className="text-sm font-semibold text-indigo-600">← Back to My links</Link>
      <div className="mt-6"><p className="text-sm font-bold uppercase tracking-widest text-indigo-600">Link analytics</p><h1 className="mt-2 text-3xl font-black sm:text-4xl">Link statistics</h1></div>
      {link.isExpired && <p className="mt-6 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">This link has expired. Visitors receive an HTTP 410 response.</p>}
      <section className="mt-8 grid gap-4 sm:grid-cols-[1fr_220px]">
        <div className="rounded-2xl border bg-white p-6 shadow-sm"><p className="text-sm font-semibold text-slate-500">Short URL</p><a href={link.shortUrl} className="mt-2 inline-flex max-w-full break-all text-lg font-bold text-indigo-700">{link.shortUrl} <ArrowUpRight size={17}/></a><button onClick={copy} className="mt-4 inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold text-slate-600"><Copy size={15}/>{copied ? "Copied!" : "Copy short URL"}</button><div className="my-6 border-t"/><p className="text-sm font-semibold text-slate-500">Original URL</p><a href={link.longUrl} target="_blank" rel="noreferrer" className="mt-2 block break-all text-sm leading-6 text-slate-700">{link.longUrl} <ExternalLink className="inline" size={13}/></a><div className="mt-6 flex flex-wrap gap-4 text-xs text-slate-400"><span>Created {new Date(link.createdAt).toLocaleString()}</span>{link.expiresAt && <span>Expires {new Date(link.expiresAt).toLocaleString()}</span>}</div></div>
        <div className="flex flex-col items-center justify-center rounded-2xl border bg-white p-6 shadow-sm"><QRCodeSVG value={link.shortUrl} size={140}/><p className="mt-3 text-xs font-semibold text-slate-500">Scan to open link</p></div>
      </section>
      <section className="mt-4 rounded-2xl border bg-white p-6 shadow-sm"><div className="flex items-center gap-3"><div className="grid h-11 w-11 place-items-center rounded-xl bg-indigo-50 text-indigo-600"><Eye size={21}/></div><div><p className="text-sm font-semibold text-slate-500">Total visits</p><p className="text-3xl font-black tabular-nums">{link.clicks.toLocaleString()}</p></div></div><p className="mt-3 text-xs text-slate-400">Each successful redirect adds one visit.</p></section>
    </main>
  );
}


function AdminDashboard() {
  const [data, setData] = useState(null);
  const [allLinks, setAllLinks] = useState({ items: [], total: 0, page: 1, pages: 1 });
  const [allLinksLoading, setAllLinksLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadAdminLinks(page) {
    setAllLinksLoading(true);
    try {
      setAllLinks(await api.adminLinks(page));
    } catch (err) {
      setError(err.message);
    } finally {
      setAllLinksLoading(false);
    }
  }

  useEffect(() => {
    api.adminOverview().then(setData).catch(err => setError(err.message));
    loadAdminLinks(1);
  }, []);

  if (error) return <main className="mx-auto min-h-[70vh] max-w-6xl px-5 py-16"><div className="rounded-2xl bg-rose-50 p-5 text-rose-700">{error}</div></main>;
  if (!data) return <main className="flex min-h-[70vh] items-center justify-center gap-2 text-slate-500"><LoaderCircle className="animate-spin"/> Loading dashboard...</main>;

  const maxDaily = Math.max(1, ...data.dailyVisits.map(day => day.visits));
  const locationTotal = data.locations.reduce((sum, item) => sum + item.visits, 0);

  return (
    <main className="mx-auto min-h-[75vh] max-w-6xl px-5 py-12 sm:py-16">
      <div>
        <p className="text-sm font-bold uppercase tracking-widest text-indigo-600">Administration</p>
        <h1 className="mt-2 text-3xl font-black sm:text-4xl">Admin dashboard</h1>
        <p className="mt-2 text-slate-500">Overview of links and visit activity across all users.</p>
      </div>

      <section className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border bg-white p-5 shadow-sm"><div className="flex items-center justify-between text-slate-500"><span className="text-sm font-semibold">Active links</span><Link2 className="text-indigo-600"/></div><p className="mt-4 text-3xl font-black tabular-nums">{data.summary.totalLinks.toLocaleString()}</p></div>
        <div className="rounded-2xl border bg-white p-5 shadow-sm"><div className="flex items-center justify-between text-slate-500"><span className="text-sm font-semibold">Registered users</span><Users className="text-indigo-600"/></div><p className="mt-4 text-3xl font-black tabular-nums">{data.summary.totalUsers.toLocaleString()}</p></div>
        <div className="rounded-2xl border bg-white p-5 shadow-sm"><div className="flex items-center justify-between text-slate-500"><span className="text-sm font-semibold">Visits (last 30 days)</span><MousePointerClick className="text-indigo-600"/></div><p className="mt-4 text-3xl font-black tabular-nums">{data.summary.visitsLast30Days.toLocaleString()}</p></div>
        <div className="rounded-2xl border bg-white p-5 shadow-sm"><div className="flex items-center justify-between text-slate-500"><span className="text-sm font-semibold">Average visits / day</span><TrendingUp className="text-indigo-600"/></div><p className="mt-4 text-3xl font-black tabular-nums">{data.summary.averageDailyVisits.toLocaleString()}</p><p className="mt-1 text-xs text-slate-400">Based on the last 30 days</p></div>
      </section>

      <section className="mt-5 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="rounded-2xl border bg-white p-5 shadow-sm sm:p-6">
          <div className="flex items-center gap-2"><BarChart3 className="text-indigo-600"/><h2 className="font-bold">Daily visits</h2></div>
          <p className="mt-1 text-xs text-slate-400">Recorded redirects during the last 30 days</p>
          <div className="mt-6 flex h-44 items-end gap-1">
            {data.dailyVisits.map(day => (
              <div key={day.date} className="group relative flex h-full flex-1 items-end" title={day.date + ": " + day.visits + " visits"}>
                <div className="w-full rounded-t-sm bg-indigo-500/80 hover:bg-indigo-700" style={{ height: Math.max(day.visits ? 5 : 2, day.visits / maxDaily * 100) + "%" }}/>
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between text-[10px] text-slate-400"><span>{data.dailyVisits[0]?.date}</span><span>{data.dailyVisits[data.dailyVisits.length - 1]?.date}</span></div>
        </div>

        <div className="rounded-2xl border bg-white p-5 shadow-sm sm:p-6">
          <div className="flex items-center gap-2"><Globe className="text-indigo-600"/><h2 className="font-bold">Visitor locations</h2></div>
          <p className="mt-1 text-xs text-slate-400">By country · last 30 days</p>
          {!data.geolocationEnabled ? (
            <p className="mt-5 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Geolocation is not configured. Add an IPINFO_TOKEN to the backend environment to enable country-level visitor locations.</p>
          ) : data.locations.length === 0 ? (
            <p className="mt-5 text-sm text-slate-500">No location data has been recorded yet.</p>
          ) : (
            <div className="mt-5 space-y-4">
              {data.locations.map(location => (
                <div key={location.country}>
                  <div className="mb-1 flex justify-between gap-3 text-sm"><span className="truncate font-medium">{location.country}</span><span className="shrink-0 tabular-nums text-slate-500">{location.visits}</span></div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-indigo-500" style={{ width: (location.visits / Math.max(1, locationTotal) * 100) + "%" }}/></div>
                </div>
              ))}
            </div>
          )}
          {data.geolocationEnabled && <p className="mt-5 text-[11px] text-slate-400">IP address data powered by <a href="https://ipinfo.io" target="_blank" rel="noreferrer" className="font-semibold text-indigo-600 hover:underline">IPinfo</a>.</p>}
        </div>
      </section>

      <section className="mt-5 overflow-hidden rounded-2xl border bg-white shadow-sm">
        <div className="border-b px-5 py-4 sm:px-6"><h2 className="font-bold">Most accessed URLs</h2><p className="mt-1 text-xs text-slate-400">Top 10 currently active short links, ranked by total clicks</p></div>
        {data.topLinks.length === 0 ? <p className="p-8 text-sm text-slate-500">No active links yet.</p> : (
          <div className="divide-y divide-slate-100">
            {data.topLinks.map(item => (
              <article key={item.code} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <div className="min-w-0">
                  <a href={item.shortUrl} target="_blank" rel="noreferrer" className="break-all font-semibold text-indigo-700 hover:underline">{item.shortUrl}</a>
                  <p className="mt-1 truncate text-sm text-slate-500">{item.longUrl}</p>
                  <p className="mt-1 text-xs text-slate-400">{item.owner.name}{item.owner.email ? " · " + item.owner.email : ""}</p>
                </div>
                <div className="shrink-0 text-left sm:text-right"><p className="text-lg font-black tabular-nums">{item.clicks.toLocaleString()}</p><p className="text-xs text-slate-400">visits</p></div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="mt-5 overflow-hidden rounded-2xl border bg-white shadow-sm">
        <div className="border-b px-5 py-4 sm:px-6">
          <h2 className="font-bold">All active shortened URLs</h2>
          <p className="mt-1 text-xs text-slate-400">{allLinks.total.toLocaleString()} links across all accounts and anonymous browsers</p>
        </div>
        {allLinksLoading ? (
          <div className="flex items-center justify-center gap-2 p-10 text-sm text-slate-500"><LoaderCircle className="animate-spin"/> Loading links...</div>
        ) : allLinks.items.length === 0 ? (
          <p className="p-8 text-sm text-slate-500">No active links yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {allLinks.items.map(item => (
              <article key={item.code} className="grid gap-2 px-5 py-4 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1fr)_70px] sm:items-center sm:px-6">
                <div className="min-w-0">
                  <a href={item.shortUrl} target="_blank" rel="noreferrer" className="break-all text-sm font-semibold text-indigo-700 hover:underline">{item.shortUrl}</a>
                  <p className="mt-1 text-xs text-slate-400">Created {new Date(item.createdAt).toLocaleDateString()}</p>
                </div>
                <p className="truncate text-sm text-slate-500" title={item.longUrl}>{item.longUrl}</p>
                <div className="min-w-0"><p className="truncate text-sm font-medium">{item.owner.name}</p><p className="truncate text-xs text-slate-400">{item.owner.email || "No account"}</p></div>
                <p className="text-sm font-bold tabular-nums sm:text-right">{item.clicks.toLocaleString()} <span className="font-normal text-slate-400">visits</span></p>
              </article>
            ))}
          </div>
        )}
        <div className="flex items-center justify-between border-t px-5 py-3 sm:px-6">
          <p className="text-xs text-slate-400">Page {allLinks.page} of {allLinks.pages}</p>
          <div className="flex gap-2">
            <button disabled={allLinksLoading || allLinks.page <= 1} onClick={() => loadAdminLinks(allLinks.page - 1)} className="rounded-lg border px-3 py-2 text-xs font-semibold text-slate-600 disabled:opacity-40">Previous</button>
            <button disabled={allLinksLoading || allLinks.page >= allLinks.pages} onClick={() => loadAdminLinks(allLinks.page + 1)} className="rounded-lg border px-3 py-2 text-xs font-semibold text-slate-600 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>
      <p className="mt-4 text-xs text-slate-400">Daily and geographic analytics are collected from redirects after visit tracking was enabled. Raw visitor IP addresses are not stored.</p>
    </main>
  );
}

function AdminRoute({ user, children }) {
  return user?.role === "admin" ? children : <Navigate to="/" replace/>;
}

function NotFound() {
  return <main className="grid min-h-[70vh] place-items-center text-center"><div><p className="font-bold text-indigo-600">404</p><h1 className="mt-2 text-3xl font-black">Page not found</h1><Link to="/" className="mt-5 inline-block font-semibold text-indigo-600">Go home</Link></div></main>;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [online, setOnline] = useState(() => navigator.onLine);

  useEffect(() => {
    const updateOnlineState = () => setOnline(navigator.onLine);
    window.addEventListener("online", updateOnlineState);
    window.addEventListener("offline", updateOnlineState);
    return () => {
      window.removeEventListener("online", updateOnlineState);
      window.removeEventListener("offline", updateOnlineState);
    };
  }, []);

  useEffect(() => {
    if (checkingSession) return;

    const scopeKey = offlineScopeKey(user);
    const synchronize = () => {
      if (!navigator.onLine) return;
      void syncPendingRequests(scopeKey, data => api.create(data))
        .catch(error => console.warn("Offline link synchronization failed:", error.message));
    };

    synchronize();
    window.addEventListener("online", synchronize);
    window.addEventListener(SYNC_REQUESTED, synchronize);
    return () => {
      window.removeEventListener("online", synchronize);
      window.removeEventListener(SYNC_REQUESTED, synchronize);
    };
  }, [checkingSession, user?.id]);

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) {
      setCheckingSession(false);
      return;
    }
    api.me()
      .then(result => setUser(result.user))
      .catch(() => localStorage.removeItem(TOKEN_KEY))
      .finally(() => setCheckingSession(false));
  }, []);

  async function handleAuthenticated(result) {
    localStorage.setItem(TOKEN_KEY, result.token);
    setUser(result.user);
    const previousBrowserId = localStorage.getItem("shortly-owner-id");
    if (previousBrowserId) {
      try {
        await movePendingScope(`browser:${previousBrowserId}`, `user:${result.user.id}`);
      } catch (error) {
        console.warn("Could not move offline requests to the account:", error.message);
      }
      try {
        await api.claimLegacy(previousBrowserId);
        localStorage.removeItem("shortly-owner-id");
      } catch (error) {
        console.warn("Could not import previous browser links:", error.message);
      }
    }
    requestPendingSync();
  }

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    setUser(null);
  }

  if (checkingSession) {
    return <div className="grid min-h-screen place-items-center text-slate-500"><LoaderCircle className="animate-spin"/></div>;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <Nav user={user} onLogout={logout}/>
      <Routes>
        <Route path="/" element={<Home user={user} online={online}/>}/>
        <Route path="/login" element={user ? <Navigate to="/my-links" replace/> : <AuthPage mode="login" onAuthenticated={handleAuthenticated}/>}/>
        <Route path="/register" element={user ? <Navigate to="/my-links" replace/> : <AuthPage mode="register" onAuthenticated={handleAuthenticated}/>}/>
        <Route path="/my-links" element={<MyLinks user={user} online={online}/>}/>
        <Route path="/admin" element={<AdminRoute user={user}><AdminDashboard/></AdminRoute>}/>
        <Route path="/:code/stats" element={<Stats/>}/>
        <Route path="*" element={<NotFound/>}/>
      </Routes>
      <footer className="border-t bg-white px-5 py-7 text-center text-xs text-slate-400">© {new Date().getFullYear()} Shortly. Simple links, made shareable.</footer>
    </div>
  );
}
