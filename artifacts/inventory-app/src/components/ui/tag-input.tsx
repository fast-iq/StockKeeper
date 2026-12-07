import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface TagInputProps {
  defaultValue?: string | null;
  name: string;
  placeholder?: string;
  className?: string;
  /** Previously used tags (from the owner's other items) for autocomplete. */
  suggestions?: string[];
}

const MAX_SUGGESTIONS = 8;

export function TagInput({
  defaultValue,
  name,
  placeholder,
  className,
  suggestions,
}: TagInputProps) {
  const [tags, setTags] = useState<string[]>(
    defaultValue
      ? defaultValue
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : [],
  );
  const [input, setInput] = useState("");
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  const addTag = (value: string) => {
    const trimmed = value.trim();
    if (trimmed && !tags.includes(trimmed)) {
      setTags((prev) => [...prev, trimmed]);
    }
    setInput("");
    setActive(-1);
  };

  const removeTag = (index: number) => {
    setTags((prev) => prev.filter((_, i) => i !== index));
  };

  // Substring match (not only prefix): a tag "Молочка" should surface for
  // "оч", and case differences must never hide an already-used tag.
  const matches = useMemo(() => {
    const q = input.trim().toLowerCase();
    if (!suggestions || !q) return [];
    return suggestions
      .filter((s) => !tags.includes(s) && s.toLowerCase().includes(q))
      .slice(0, MAX_SUGGESTIONS);
  }, [input, suggestions, tags]);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && matches.length) {
      e.preventDefault();
      setActive((a) => (a + 1) % matches.length);
    } else if (e.key === "ArrowUp" && matches.length) {
      e.preventDefault();
      setActive((a) => (a <= 0 ? matches.length - 1 : a - 1));
    } else if (e.key === "Escape") {
      setActive(-1);
    } else if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addTag(active >= 0 && matches[active] ? matches[active] : input);
    } else if (e.key === "Tab" && active >= 0 && matches[active]) {
      // Tab accepts the highlighted suggestion; without a highlight it keeps
      // its normal focus-navigation behavior.
      e.preventDefault();
      addTag(matches[active]);
    } else if (e.key === "Backspace" && !input && tags.length > 0) {
      removeTag(tags.length - 1);
    }
  };

  return (
    <div
      className={cn(
        "flex flex-wrap gap-1.5 min-h-10 p-2 rounded-md border border-input bg-background cursor-text transition-colors focus-within:border-ring",
        className,
      )}
      onClick={() => inputRef.current?.focus()}
    >
      <input type="hidden" name={name} value={tags.join(",")} />
      {tags.map((tag, i) => (
        <span
          key={i}
          className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-primary/15 text-primary text-xs font-medium border border-primary/25"
        >
          {tag}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              removeTag(i);
            }}
            className="hover:text-destructive transition-colors ml-0.5"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}
      <input
        ref={inputRef}
        type="text"
        value={input}
        onChange={(e) => {
          setInput(e.target.value);
          setActive(-1);
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => input.trim() && addTag(input)}
        placeholder={tags.length === 0 ? placeholder : ""}
        className="flex-1 min-w-24 bg-transparent outline-none text-sm placeholder:text-muted-foreground py-0.5"
      />
      {matches.length > 0 && (
        <div className="w-full flex flex-wrap gap-1.5 pt-1 border-t border-border/50 mt-0.5">
          {matches.map((s, i) => (
            <button
              key={s}
              type="button"
              // Keep focus in the text input (no blur-commit before the pick).
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => addTag(s)}
              className={cn(
                "px-2 py-0.5 rounded-md text-xs border transition-colors",
                i === active
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-muted/50 text-muted-foreground border-border hover:bg-muted",
              )}
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
