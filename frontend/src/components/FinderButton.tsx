import type { ButtonHTMLAttributes } from "react";
import { AppIcon } from "./AppIcon";
import "./FileSourceIcons.css";

export function FinderIcon({ size = 28 }: { size?: number | string }) {
  return <svg viewBox="0 0 32 32" width={size} height={size} style={{ width: size, height: size, flexShrink: 0 }} aria-hidden="true" focusable="false">
    <rect x="1" y="1" width="30" height="30" rx="7" fill="#63a3ed" />
    <path d="M18 1 H24 Q31 1 31 8 V24 Q31 31 24 31 H17 L19 20 H13Z" fill="#e2e8ee" />
    <path d="M9 9 V14 M23 9 V14 M7 21 Q16 28 25 20" stroke="#222936" strokeWidth="1.6" fill="none" strokeLinecap="round" />
  </svg>;
}

export function DropboxFileIcon({ size = 28 }: { size?: number | string }) {
  return <AppIcon name="dropbox" size={size} className="dropbox-file-icon" />;
}

export function FinderButton({ type = "button", children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} {...props}>
      <FinderIcon />
      {children}
    </button>
  );
}
