import { useEffect, useId, useRef, useState } from "react";
import { AppIcon } from "../icon";

export function ConversationTitleMenu({ title, disabled, armed, onRename, onShare, onDelete }: {
  title: string; disabled: boolean; armed: boolean; onRename: () => void; onShare: () => void; onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const expanded = open && !disabled;
  useEffect(() => {
    if (!expanded) return;
    root.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const dismiss = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [expanded]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  function close() { setOpen(false); trigger.current?.focus(); }
  return <div ref={root} className="conv-title-menu" onPointerDown={event => event.stopPropagation()} onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }} onKeyDown={event => {
    if (event.key === "Escape" && expanded) { event.preventDefault(); event.stopPropagation(); close(); }
    else if (expanded && ["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
      const buttons = Array.from(root.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []);
      if (!buttons.length) return;
      event.preventDefault(); event.stopPropagation();
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }
  }}>
    <button ref={trigger} className="conv-title__label" type="button" title={title} disabled={disabled} aria-haspopup="menu" aria-expanded={expanded} aria-controls={expanded ? menuId : undefined} onClick={() => setOpen(value => !value)}>{title}</button>
    {expanded && <div id={menuId} role="menu" className="conv-title-menu__actions">
      <button type="button" role="menuitem" onClick={() => { setOpen(false); onRename(); }}><AppIcon name="pencil-square" size={16}/>Rename</button>
      <button type="button" role="menuitem" onClick={() => { close(); onShare(); }}><AppIcon name="share" size={16}/>Share</button>
      <button type="button" role="menuitem" data-armed={armed} onClick={() => { if (armed) close(); onDelete(); }}><AppIcon name={armed ? "trash-confirm" : "trash"} size={16}/>{armed ? "Confirm delete" : "Delete"}</button>
    </div>}
  </div>;
}
