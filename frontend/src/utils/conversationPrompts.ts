export interface ReusablePrompt {
  title: string;
  brief?: string;
  prompt: string;
}

export function splitPromptSuggestions(content: string) {
  const prompts: ReusablePrompt[] = [];
  const answer = content.replace(/^```plato-prompt[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*(?=\r?$)/gm, (block, value: string) => {
    try {
      const { title, brief, prompt } = JSON.parse(value);
      if (typeof title !== "string" || typeof prompt !== "string" ||
          !title.trim() || title.length > 100 || !prompt.trim() || prompt.length > 8000) return block;
      prompts.push({ title: title.trim(), brief: typeof brief === "string" ? brief.trim().slice(0, 400) : undefined, prompt: prompt.trim() });
      return "";
    } catch {
      return block;
    }
  });
  return { answer: answer.trim(), prompts };
}
