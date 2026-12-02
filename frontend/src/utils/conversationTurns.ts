import type { ConversationMessage } from "../types";

export function getLatestConversationTurn(messages: ConversationMessage[]) {
  let assistantIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "assistant") {
      assistantIndex = index;
      break;
    }
  }

  let userIndex = -1;
  const searchStart =
    assistantIndex >= 0 ? assistantIndex - 1 : messages.length - 1;
  for (let index = searchStart; index >= 0; index -= 1) {
    if (messages[index]?.role === "user") {
      userIndex = index;
      break;
    }
  }

  const removableIds = new Set<number>();
  if (userIndex >= 0) {
    removableIds.add(messages[userIndex].id);
  }
  if (assistantIndex > userIndex) {
    removableIds.add(messages[assistantIndex].id);
  }

  return {
    userIndex,
    assistantIndex,
    userEntry: userIndex >= 0 ? messages[userIndex] : null,
    assistantEntry:
      assistantIndex > userIndex ? messages[assistantIndex] : null,
    remaining: messages.filter((message) => !removableIds.has(message.id)),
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
