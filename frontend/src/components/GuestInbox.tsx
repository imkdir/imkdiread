import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate, type Location } from "react-router-dom";
import type { User } from "../types";
import { discardImportedActivity, readGuestActivity } from "../services/guestActivity";
import { request } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { showToast } from "../utils/toast";
import { PanelSurface } from "../ui/panel";
import { LoginBookCameo, type LoginBookScene } from "./LoginBookCameo";
import { SignupIllustration, type SignupBenefit } from "./SignupIllustration";
import { useAuth } from "./AuthContext";
import "./BookmarkForm.css";
import "./GuestInbox.css";

const benefits: Array<{ illustration: SignupBenefit; text: string }> = [
  { illustration: "progress", text: "Keep your reading progress with your account." },
  { illustration: "vocabulary", text: "Build a vocabulary list as you read." },
  { illustration: "want", text: "Keep a want list for books you’d like to read." },
  { illustration: "conversation", text: "Talk through passages with AI." },
  { illustration: "quotes", text: "Keep your saved quotes with your account." },
  { illustration: "export", text: "Export your reading data (coming later)." },
];

function SignupBenefits({ running }: { running: boolean }) {
  const [rotation, setRotation] = useState({ current: 0, previous: -1 });
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setRotation(({ current }) => ({
      current: (current + 1) % benefits.length,
      previous: current,
    })), 6000);
    return () => window.clearInterval(timer);
  }, [running]);

  return (
    <>
      <ul className="guest-inbox__benefits-accessible">
        {benefits.map(({ text }) => <li key={text}>{text}</li>)}
      </ul>
      <div className="guest-inbox__benefit-slot" data-running={running} aria-hidden="true">
        {benefits.map(({ illustration, text }, position) => (
          <div
            className="guest-inbox__benefit"
            data-current={position === rotation.current}
            data-previous={position === rotation.previous}
            key={illustration}
          >
            <div className="guest-inbox__benefit-icon">
              {running && <SignupIllustration benefit={illustration} />}
            </div>
            <span className="guest-inbox__benefit-tagline">
              {running && position === rotation.current
                ? Array.from(text, (letter, index) => (
                    <span key={index} style={{ animationDelay: `${140 + index * 18}ms` }}>{letter}</span>
                  ))
                : text}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

export function GuestInbox({ isOpen }: { isOpen: boolean }) {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [invited, setInvited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cameo, setCameo] = useState<{ open: boolean; scene: LoginBookScene }>({ open: isOpen, scene: "walk" });
  const [error, setError] = useState("");

  if (cameo.open !== isOpen) {
    setCameo({ open: isOpen, scene: isOpen ? cameo.scene : cameo.scene === "walk" ? "horse" : "walk" });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const form = new FormData(event.currentTarget);
    const snapshot = invited ? readGuestActivity() : [];
    setBusy(true);
    setError("");
    try {
      const response = await request(invited ? "/api/auth/register" : "/api/auth/login", {
        method: "POST",
        timeoutMs: invited ? 30_000 : undefined,
        body: JSON.stringify({
          username: form.get("username"),
          password: form.get("password"),
          ...(invited && { inviteCode: form.get("inviteCode"), guestActivity: snapshot }),
        }),
      });
      const data = await readJsonSafe<{ user?: User; token?: string; error?: string; importedWorkIds?: string[] }>(response);
      if (!response.ok || !data?.user || !data.token) {
        throw new Error(getApiErrorMessage(data, invited ? "Could not sign up." : "Could not sign in."));
      }
      if (invited) {
        const imported = data.importedWorkIds ?? [];
        try {
          discardImportedActivity(snapshot, imported);
        } catch {
          // The account was created even if this browser will not clear local history.
        }
        showToast(imported.length ? "Account created. Your guest activity was imported." : "Account created.", { tone: "success" });
      }
      login(data.user, data.token);
      const from = location.pathname === "/" ? location.state?.from as Location | undefined : undefined;
      if (from) navigate(from.pathname + from.search + from.hash, { replace: true });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not continue.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PanelSurface as="div" scroll="surface" className="bookmark-form-panel guest-inbox">
      <form className="bookmark-form" onSubmit={submit}>
        <div className="bookmark-form__hero">
          <div id="guest-inbox-benefits" inert={!invited}>
            <SignupBenefits running={invited && isOpen} />
          </div>
          {isOpen && !invited && <LoginBookCameo scene={cameo.scene} />}
        </div>
        <div className="bookmark-form__fields">
          <input aria-label="Username" name="username" placeholder="Username" autoComplete="username" required />
          <input
            aria-label="Password"
            name="password"
            type="password"
            placeholder="Password"
            autoComplete={invited ? "new-password" : "current-password"}
            required
          />
          <input
            id="guest-inbox-invite"
            aria-label="Invite code"
            name="inviteCode"
            placeholder="Invite code"
            required={invited}
            disabled={!invited}
            inert={!invited}
          />
        </div>
        <div className="bookmark-form__footer">
          {error && <p className="bookmark-form__error" role="alert">{error}</p>}
          <div className="bookmark-form__actions">
            <button
              type="button"
              aria-expanded={invited}
              aria-controls="guest-inbox-benefits guest-inbox-invite guest-inbox-note"
              disabled={busy}
              onClick={() => {
                setError("");
                setInvited(!invited);
              }}
            >{invited ? "Back to sign in" : "I’m Invited"}</button>
            <button type="submit" disabled={busy}>{invited ? "Sign up" : "Sign in"}</button>
          </div>
          <p id="guest-inbox-note" className="guest-inbox__storage-note" inert={!invited}>
            Guest progress and quotes are saved only in this browser. Clearing its data can erase them.
            Sign up to bring your activity into your account.
          </p>
        </div>
      </form>
    </PanelSurface>
  );
}
