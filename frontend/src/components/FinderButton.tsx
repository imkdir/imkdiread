import type { ButtonHTMLAttributes } from "react";
import logo from "../assets/imgs/finder.png";
import { AppIcon } from "./AppIcon";
import "./FileSourceIcons.css";

export function FinderIcon({ size = 28 }: { size?: number | string }) {
  return <img src={logo} width={size} height={size} alt="" style={{ width: size, height: size }} />;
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
