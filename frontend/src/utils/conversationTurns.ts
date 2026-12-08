import type { ConversationMessage } from "../types";

export function getLatestConversationTurn(messages: ConversationMessage[]) {
  let userIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "user") {
      userIndex = index;
      break;
    }
  }
  let assistantIndex = -1;
  for (let index = messages.length - 1; index > userIndex && userIndex >= 0; index -= 1) {
    if (messages[index]?.role === "assistant") {
      assistantIndex = index;
      break;
    }
  }

  return {
    userIndex,
    assistantIndex,
    userEntry: userIndex >= 0 ? messages[userIndex] : null,
    assistantEntry:
      assistantIndex > userIndex ? messages[assistantIndex] : null,
  };
}

interface ConversationTurnReplacementTarget {
  userEntryId: number;
  assistantEntryId: number | null;
  insertionIndex: number;
}

export function applyOptimisticTurnReplacement(
  messages: ConversationMessage[],
  replacementTarget: ConversationTurnReplacementTarget,
  userMessage: string,
) {
  return messages.flatMap((entry) => {
    if (
      replacementTarget.assistantEntryId !== null &&
      entry.id === replacementTarget.assistantEntryId
    ) {
      return [];
    }

    if (entry.id === replacementTarget.userEntryId) {
      return [{ ...entry, content: userMessage }];
    }

    return [entry];
  });
}

export function applyResolvedTurnReplacement(
  messages: ConversationMessage[],
  replacementTarget: ConversationTurnReplacementTarget,
  replacementEntries: ConversationMessage[],
) {
  const filteredMessages = messages.filter((entry) => {
    if (entry.id === replacementTarget.userEntryId) {
      return false;
    }

    if (
      replacementTarget.assistantEntryId !== null &&
      entry.id === replacementTarget.assistantEntryId
    ) {
      return false;
    }

    return true;
  });

  const boundedInsertionIndex = Math.max(
    0,
    Math.min(replacementTarget.insertionIndex, filteredMessages.length),
  );

  return [
    ...filteredMessages.slice(0, boundedInsertionIndex),
    ...replacementEntries,
    ...filteredMessages.slice(boundedInsertionIndex),
  ];
}

export function getLatestConversationEntry(messages: ConversationMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role !== "meta") {
      return messages[index];
    }
  }

  return null;
}

export function getLatestConversationEntryId(messages: ConversationMessage[]) {
  return getLatestConversationEntry(messages)?.id || 0;
}

export function createConversationMetaMessage(
  id: number,
  metaType: NonNullable<ConversationMessage["meta_type"]>,
  content: string,
  detail?: string,
): ConversationMessage {
  return {
    id,
    role: "meta",
    content,
    created_at: new Date().toISOString(),
    quote_id: 0,
    meta_type: metaType,
    meta_display: "divider",
    meta_detail: detail,
  };
}

export function mergeTrailingMetaMessage(
  messages: ConversationMessage[],
  nextMessage: ConversationMessage,
) {
  let trailingStart = messages.length;
  while (trailingStart > 0 && messages[trailingStart - 1]?.role === "meta") {
    trailingStart -= 1;
  }

  const leadingMessages = messages.slice(0, trailingStart);
  const trailingMessages = messages.slice(trailingStart).filter((message) => {
    return !(
      message.role === "meta" &&
      message.meta_type &&
      message.meta_type === nextMessage.meta_type
    );
  });

  return [...leadingMessages, ...trailingMessages, nextMessage];
}

// Preserve unchanged row objects across authoritative reloads. Local notice rows
// are intentionally not treated as persisted messages.
export function reconcileConversationHistory(previous: ConversationMessage[], incoming: ConversationMessage[]) {
  const byId = new Map(previous.map(entry => [entry.id, entry]));
  const next = incoming.map(entry => {
    const old = byId.get(entry.id);
    return old && old.role === entry.role && old.content === entry.content
      && old.created_at === entry.created_at && old.quote_id === entry.quote_id
      && old.citation_key === entry.citation_key
      && JSON.stringify(old.quoted_texts) === JSON.stringify(entry.quoted_texts)
      && JSON.stringify(old.page_attachments) === JSON.stringify(entry.page_attachments)
      && JSON.stringify(old.selected_tools) === JSON.stringify(entry.selected_tools)
      && old.meta_type === entry.meta_type && old.meta_detail === entry.meta_detail
      && old.meta_display === entry.meta_display ? old : entry;
  });
  return next.length === previous.length && next.every((entry, index) => entry === previous[index]) ? previous : next;
}
