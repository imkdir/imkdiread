export function OpeningWord({ text }: { text: string }) {
  const match = /\S+/.exec(text);
  if (!match) return text;

  const [word] = match;
  return (
    <>
      {text.slice(0, match.index)}
      <span className="reader-opening-word">{word}</span>
      {text.slice(match.index + word.length)}
    </>
  );
}
