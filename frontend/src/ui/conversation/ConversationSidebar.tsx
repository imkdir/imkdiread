import { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { ConversationHistory } from "./ConversationHistory";
import { PanelButton } from "../panel";
import { useSoftScrollEdges, type EdgeSelectors } from "../scroll";

const historyScrollEdges: EdgeSelectors = { body: ".conv-history__rows" };

type Props = ComponentProps<typeof ConversationHistory> & {
  topInset: number;
  preferences?: ReactNode;
  onOpenPreferences: () => void;
  onBack: () => void;
};

export function ConversationSidebar({ topInset, preferences, onOpenPreferences, onBack, onClose, ...history }: Props) {
  const root = useRef<HTMLElement>(null);
  useSoftScrollEdges(root, historyScrollEdges);
  const showingPreferences = Boolean(preferences);
  const previous = useRef(showingPreferences);
  useLayoutEffect(() => {
    if (previous.current === showingPreferences) return;
    previous.current = showingPreferences;
    if (!showingPreferences) root.current?.querySelector<HTMLElement>(".conv-history__gear")?.focus({ preventScroll: true });
  }, [showingPreferences]);

  return <aside ref={root} className="conv-history" style={{ top: topInset }} aria-label={showingPreferences ? "Conversation preferences" : "Conversation history"} onKeyDown={event => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      if (!showingPreferences) onClose();
      else onBack();
    }
  }}>
    <ConversationHistory {...history} onClose={onClose} hidden={showingPreferences} />
    {showingPreferences ? preferences
      : <footer className="conv-history__footer"><PanelButton className="conv-history__gear" variant="icon" icon="settings" aria-label="Conversation preferences" title="Conversation preferences" onClick={onOpenPreferences} /></footer>}
  </aside>;
}
