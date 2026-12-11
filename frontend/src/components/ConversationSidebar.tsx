import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { ConversationHistory } from "../ui/conversation";
import { PanelButton } from "../ui/panel";
import { ConversationPreferences, type ConversationPreferencePage } from "./ConversationPreferences";

type Props = ComponentProps<typeof ConversationHistory> & {
  topInset: number;
  page: ConversationPreferencePage | null;
  onPageChange: (page: ConversationPreferencePage | null) => void;
  onBack: () => void;
};

export function ConversationSidebar({ topInset, page, onPageChange, onBack, onClose, ...history }: Props) {
  const root = useRef<HTMLElement>(null);
  const previousPage = useRef(page);
  useLayoutEffect(() => {
    if (previousPage.current === page) return;
    previousPage.current = page;
    if (page === null) root.current?.querySelector<HTMLElement>(".conv-history__gear")?.focus({ preventScroll: true });
  }, [page]);

  return <aside ref={root} className="conv-history" style={{ top: topInset }} aria-label={page ? "Conversation preferences" : "Conversation history"} onKeyDown={event => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      if (page === null) onClose();
      else onBack();
    }
  }}>
    <ConversationHistory {...history} onClose={onClose} hidden={page !== null} />
    {page ? <ConversationPreferences page={page} onSelect={onPageChange} />
      : <footer className="conv-history__footer"><PanelButton className="conv-history__gear" variant="icon" icon="settings" aria-label="Conversation preferences" title="Conversation preferences" onClick={() => onPageChange("root")} /></footer>}
  </aside>;
}
