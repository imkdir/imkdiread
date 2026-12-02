import { useRef, type ReactNode } from "react";
import { useElasticMedia } from "../hooks/useElasticMedia";
import { usePersonalImage } from "../hooks/usePersonalImage";
import { PanelImageUpload } from "../ui/panel";
import "./ProfileBanner.css";

export function ProfileBanner({ source, active = true, disabled, onSelect, leading, children }: {
  source?: string | null;
  active?: boolean;
  disabled?: boolean;
  onSelect?: (file: File) => void;
  leading?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const url = usePersonalImage(source ?? undefined);
  useElasticMedia(ref, active, { handlePull: true });

  return (
    <div ref={ref} className="profile-banner elastic-media">
      <div className="profile-banner__media elastic-media__content">
        <div className="profile-banner__image">
          {url && <img src={url} alt="" />}
        </div>
        <div className="profile-banner__image profile-banner__bleed" aria-hidden="true">
          {url && <img src={url} alt="" />}
        </div>
      </div>
      {leading && <div className="profile-banner__leading">{leading}</div>}
      {onSelect && (
        <PanelImageUpload
          shape="square"
          className="profile-banner__upload"
          aria-label="Change profile banner"
          title="Change profile banner"
          placeholderSize={18}
          disabled={disabled}
          onSelect={onSelect}
        />
      )}
      <div className="profile-banner__identity">{children}</div>
    </div>
  );
}
