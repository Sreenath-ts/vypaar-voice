import { useEffect, useState } from "react";
import { api, sarvamKeyConfigured, type PublicUser } from "./api";
import Login from "./screens/Login";
import LanguagePick from "./screens/LanguagePick";
import Setup from "./screens/Setup";
import Helper from "./voice/Helper";
import Activity from "./ui/Activity";
import Feedback from "./ui/Feedback";
import { GuideButton, GuidePanel, useGuide } from "./ui/Guide";

// Login -> (first login) language -> setup phrases -> home (orb and recent activity).

type Stage = "loading" | "login" | "language" | "setup" | "home";

export default function App() {
  const [stage, setStage] = useState<Stage>("loading");
  const [user, setUser] = useState<PublicUser | null>(null);
  const guide = useGuide();
  const [keyMissing, setKeyMissing] = useState(false);

  useEffect(() => {
    sarvamKeyConfigured().then((ok) => setKeyMissing(!ok));
  }, []);

  useEffect(() => {
    api
      .me()
      .then(({ user }) => {
        setUser(user);
        setStage(user.needsLanguage ? "language" : "home");
      })
      .catch(() => setStage("login"));
  }, []);

  function afterLogin(u: PublicUser) {
    setUser(u);
    setStage(u.needsLanguage ? "language" : "home");
  }

  async function logout() {
    await api.logout().catch(() => undefined);
    setUser(null);
    setStage("login");
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col gap-6 px-4 py-6">
      <header className="flex items-center justify-between">
        {stage === "home" ? <GuideButton open={guide.open} onToggle={guide.toggle} /> : <span className="w-16" />}
        <h1 className="neon-title text-xl">VYAPAR VOICE</h1>
        {stage === "home" ? (
          <button type="button" onClick={logout} className="neon-button px-3 text-xs">
            Logout
          </button>
        ) : (
          <span className="w-16" />
        )}
      </header>

      {stage === "home" && guide.open && (
        <GuidePanel language={user?.language ?? "en"} onClose={guide.close} />
      )}

      {stage === "loading" && <p className="text-center text-[var(--muted)]">Loading...</p>}

      {stage === "login" && (
        <div className="flex flex-1 flex-col justify-center">
          <Login onLoggedIn={afterLogin} />
        </div>
      )}

      {stage === "language" && (
        <div className="flex flex-1 flex-col justify-center">
          <LanguagePick
            onChosen={(u) => {
              setUser(u);
              setStage("setup");
            }}
          />
        </div>
      )}

      {stage === "setup" && (
        <div className="flex flex-1 flex-col justify-center">
          <Setup onDone={() => setStage("home")} />
        </div>
      )}

      {stage === "home" && (
        <>
          {keyMissing && (
            <p role="alert" className="neon-card p-3 text-sm text-[var(--neon-magenta)]">
              Voice is off: the Sarvam key is not set on the server. Add SARVAM_API_KEY to .env and restart the app.
            </p>
          )}
          <p className="text-center text-xs text-[var(--muted)]">{user?.phone}</p>
          <Helper language={user?.language ?? null} />
          <Activity />
          <Feedback />
        </>
      )}
    </main>
  );
}
