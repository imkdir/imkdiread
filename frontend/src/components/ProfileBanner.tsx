import { useRef, type ReactNode } from "react";
import { useElasticMedia } from "../hooks/useElasticMedia";
import { usePersonalImage } from "../hooks/usePersonalImage";
import "./ProfileBanner.css";

export function ProfileBanner({ source, active = true, children }: {
  source?: string | null;
  active?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const url = usePersonalImage(source ?? undefined);
  useElasticMedia(ref, active);

  return (
    <div ref={ref} className="profile-banner elastic-media" data-panel-chrome-reveal>
      <div className="profile-banner__image profile-banner__bleed" aria-hidden="true">
        {url && <img src={url} alt="" />}
      </div>
      <div className="profile-banner__media elastic-media__content">
        <div className="profile-banner__image">
          {url && <img src={url} alt="" />}
        </div>
      </div>
      <div className="profile-banner__identity">{children}</div>
    </div>
  );
}
