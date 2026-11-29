import { useState, type FormEvent } from "react";
import { api, ApiError, type PublicUser } from "../api";

type Props = { onLoggedIn: (user: PublicUser) => void };

export default function Login({ onLoggedIn }: Props) {
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const { user } = await api.login(phone, pin);
      onLoggedIn(user);
    } catch (err) {
      if (err instanceof ApiError && err.code === "locked") {
        const minutes = Math.ceil(Number(err.body.retryAfterSeconds ?? 0) / 60);
        setError(`Too many wrong PINs. Try again in ${minutes} minutes.`);
      } else if (err instanceof ApiError && err.code === "invalid_credentials") {
        const left = Number(err.body.attemptsLeft ?? 0);
        setError(`Wrong PIN. ${left} tries left.`);
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Sorry, could not reach the server.");
      }
      setPin("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="w-full space-y-4">
      <label className="block text-sm">
        <span className="text-[var(--neon-cyan)]">Phone number</span>
        <input
          className="mt-1 w-full rounded-lg border border-[var(--neon-cyan)]/50 bg-black/40 px-3 py-3 text-lg outline-none focus:border-[var(--neon-cyan)]"
          inputMode="tel"
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="98xxxxxxxx"
          required
        />
      </label>
      <label className="block text-sm">
        <span className="text-[var(--neon-magenta)]">4-digit PIN</span>
        <input
          className="mt-1 w-full rounded-lg border border-[var(--neon-magenta)]/50 bg-black/40 px-3 py-3 text-lg tracking-[0.5em] outline-none focus:border-[var(--neon-magenta)]"
          type="password"
          inputMode="numeric"
          autoComplete="current-password"
          maxLength={4}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
          required
        />
      </label>
      {error && <p role="alert" className="text-sm text-[var(--bad)]">{error}</p>}
      <button
        type="submit"
        disabled={busy || pin.length !== 4 || phone.replace(/\D/g, "").length < 10}
        className="w-full rounded-lg bg-[var(--neon-cyan)] py-3 font-semibold text-black shadow-[0_0_18px_var(--neon-cyan)] disabled:opacity-40"
      >
        {busy ? "Checking..." : "Login"}
      </button>
    </form>
  );
}
