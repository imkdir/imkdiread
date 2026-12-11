import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { ConversationHistory } from "../ui/conversation";
import { PanelButton } from "../ui/panel";
import { ConversationPreferences, type ConversationPreferencePage } from "./ConversationPreferences";

type Props = ComponentProps<typeof ConversationHistory> & { topInset: number };

export function ConversationSidebar({ topInset, onClose, ...history }: Props) {
  const [page, setPage] = useState<ConversationPreferencePage | null>(null);
  const root = useRef<HTMLElement>(null);
  const previousPage = useRef(page);
  useLayoutEffect(() => {
    if (previousPage.current === page) return;
    previousPage.current = page;
    root.current?.querySelector<HTMLElement>(page ? ".conv-history__preferences .plato-panel-nav-btn" : ".conv-history__gear")?.focus({ preventScroll: true });
  }, [page]);

  function back() {
    if (page === null) onClose();
    else setPage(page === "root" ? null : "root");
  }

  return <aside ref={root} className="conv-history" style={{ top: topInset }} aria-label={page ? "Conversation preferences" : "Conversation history"} onKeyDown={event => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      back();
    }
  }}>
    <ConversationHistory {...history} onClose={onClose} hidden={page !== null} />
    {page ? <ConversationPreferences page={page} onSelect={setPage} onBack={back} />
      : <footer className="conv-history__footer"><PanelButton className="conv-history__gear" variant="icon" icon="settings" aria-label="Conversation preferences" title="Conversation preferences" onClick={() => setPage("root")} /></footer>}
  </aside>;
}
