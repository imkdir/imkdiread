import type { ButtonHTMLAttributes } from "react";
import logo from "../assets/imgs/finder.png";

export function FinderButton({ type = "button", children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} {...props}>
      <img src={logo} width={28} height={28} alt="" />
      {children}
    </button>
  );
}
