import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate, type Location } from "react-router-dom";
import type { User } from "../types";
import { discardImportedActivity, readGuestActivity } from "../services/guestActivity";
import { requestBody } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";
import { PanelButton, PanelIssue, PanelSurface } from "../ui/panel";
import { LoginBookCameo, type LoginBookScene } from "./LoginBookCameo";
import { SignupIllustration, type SignupBenefit } from "./SignupIllustration";
import { useAuth } from "./AuthContext";
import "./BookmarkForm.css";
import "./GuestInbox.css";

const benefits: Array<{ illustration: SignupBenefit; text: string }> = [
  { illustration: "progress", text: "Sync progress across devices." },
  { illustration: "vocabulary", text: "Build a list of saved words." },
  { illustration: "want", text: "Save books you want to read." },
  { illustration: "conversation", text: "Talk through passages with AI." },
  { illustration: "quotes", text: "Collect your favorite quotes." },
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
      const data = await requestBody(
        invited ? "/api/auth/register" : "/api/auth/login",
        {
          method: "POST",
          timeoutMs: invited ? 30_000 : undefined,
          body: JSON.stringify({
            username: form.get("username"),
            password: form.get("password"),
            ...(invited && { inviteCode: form.get("inviteCode"), guestActivity: snapshot }),
          }),
        },
        async response => {
          const payload = await readJsonSafe<{ user?: User; token?: string; error?: string; importedWorkIds?: string[] }>(response);
          if (!response.ok || !payload?.user || !payload.token) {
            throw new Error(getApiErrorMessage(payload, invited ? "Couldn’t sign up." : "Couldn’t sign in."));
          }
          return payload as { user: User; token: string; importedWorkIds?: string[] };
        },
      );
      if (invited) {
        const imported = data.importedWorkIds ?? [];
        try {
          discardImportedActivity(snapshot, imported);
        } catch {
          // The account was created even if this browser will not clear local history.
        }
      }
      login(data.user, data.token);
      const from = location.pathname === "/" ? location.state?.from as Location | undefined : undefined;
      if (from) navigate(from.pathname + from.search + from.hash, { replace: true });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn’t continue.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PanelSurface as="div" scroll="surface" className="bookmark-form-panel guest-inbox">
      {error && <PanelIssue message={error} onDismiss={() => setError("")} />}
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
          <div className="bookmark-form__actions">
            <PanelButton
              variant="text"
              aria-expanded={invited}
              aria-controls="guest-inbox-benefits guest-inbox-invite guest-inbox-note"
              disabled={busy}
              onClick={() => {
                setError("");
                setInvited(!invited);
              }}
            >{invited ? "Back to sign in" : "Have an invite"}</PanelButton>
            <PanelButton type="submit" variant="bordered" disabled={busy}>{invited ? "Sign up" : "Sign in"}</PanelButton>
          </div>
          <p id="guest-inbox-note" className="guest-inbox__storage-note" inert={!invited}>
            Guest activity stays in this browser until you sign up.
          </p>
        </div>
      </form>
    </PanelSurface>
  );
}
