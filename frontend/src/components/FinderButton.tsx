import type { ButtonHTMLAttributes } from "react";
import logo from "../assets/imgs/finder.png";
import { AppIcon } from "./AppIcon";
import "./FileSourceIcons.css";

export function FinderIcon() {
  return <img src={logo} width={28} height={28} alt="" />;
}

export function DropboxFileIcon() {
  return <AppIcon name="dropbox" size={28} className="dropbox-file-icon" />;
}

export function FinderButton({ type = "button", children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} {...props}>
      <FinderIcon />
      {children}
    </button>
  );
}
