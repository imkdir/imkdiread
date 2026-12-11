export interface SelectedConversationTool {
  title: string;
  prompt: string;
  /** UTF-16 offset within the submitted instruction. Legacy tools omit it. */
  offset?: number;
}

export interface ReusablePrompt {
  title: string;
  brief?: string | null;
  prompt: string;
}

export interface SavedPrompt extends ReusablePrompt {
  id: number;
  source_prompt?: string | null;
}

export type OnlineProvider = "free-dictionary" | "gemini";

export interface DictionaryIllustration {
  url: string;
  width: number;
  height: number;
  subject: string;
  articleUrl: string;
  sourceUrl: string;
  license: string;
  licenseUrl: string | null;
  attribution: string;
}

export interface WordDefinition {
  word?: string;
  phonetic?: string;
  context?: { text: string } | null;
  lore_note?: string | null;
  provider?: OnlineProvider;
  illustration_subject?: string | null;
  is_visualizable?: boolean;
  /** Older responses may include an unverified thumbnail. Never render it directly. */
  image_url?: string | null;
  meanings?: Array<{
    partOfSpeech: string;
    definitions: Array<{ definition: string }>;
  }>;
}

export interface WordData extends WordDefinition {
  dictionary_entries?: Array<{ dictionary: string; file: string; headword?: string }>;
  online_entries?: Partial<Record<OnlineProvider, WordDefinition>>;
}

export interface SavedWord {
  id: number;
  word: string;
  word_data: WordData | null;
}

export interface BookVocabulary {
  book: { title: string; coverUrl: string | null };
  vocabularies: SavedWord[];
}

export function displayWord(word: string) {
  return word.replace(/[·|]/g, "");
}

// Vocabulary identity is case-insensitive (the server stores lowercase words).
// Remove only the same dictionary display separators used for headwords, not
// suffixes, punctuation or accents that distinguish different entries.
export function matchesSavedHeadword(headword: string | undefined, word: string): boolean {
  const key = (value: string) => displayWord(value).normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  return Boolean(headword && key(headword) && key(headword) === key(word));
}
