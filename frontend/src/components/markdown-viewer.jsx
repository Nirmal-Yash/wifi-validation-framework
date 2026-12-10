import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";

function safeUrlTransform(url) {
  const raw = String(url || "").trim();
  if (!raw) return "";
  if (/^(https?:|mailto:|\/|#)/i.test(raw)) return raw;
  return "";
}

function CodeBlock({ className, children, ...props }) {
  const [copied, setCopied] = useState(false);
  const text = String(children || "").replace(/\n$/, "");
  const isBlock = Boolean(className) || text.includes("\n");
  if (!isBlock) {
    return (
      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12px]" {...props}>
        {children}
      </code>
    );
  }
  const onCopy = async () => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      }
    } catch {
      /* ignore clipboard denial in headless test environments */
    }
  };
  return (
    <div className="relative my-3 rounded-lg border border-border bg-muted/60 overflow-hidden">
      <button
        type="button"
        onClick={onCopy}
        aria-label="Copy code block"
        className="absolute right-2 top-2 inline-flex items-center gap-1 rounded border border-border bg-background/90 px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
      >
        {copied ? <><Check size={12} />Copied</> : <><Copy size={12} />Copy</>}
      </button>
      <pre className="overflow-x-auto p-3 pr-16 text-xs leading-relaxed font-mono">
        <code className={className} {...props}>{text}</code>
      </pre>
    </div>
  );
}

export function MarkdownViewer({ content, className = "" }) {
  return (
    <div className={`nr-markdown space-y-3 text-sm leading-relaxed ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={safeUrlTransform}
        components={{
          h1: ({ children }) => <h2 className="text-xl font-bold tracking-tight mt-4 mb-2 border-b border-border pb-1">{children}</h2>,
          h2: ({ children }) => <h3 className="text-lg font-semibold tracking-tight mt-4 mb-1.5">{children}</h3>,
          h3: ({ children }) => <h4 className="text-base font-semibold mt-3 mb-1">{children}</h4>,
          p: ({ children }) => <p className="my-2 text-foreground/90">{children}</p>,
          ul: ({ children }) => <ul className="list-disc pl-5 my-2 space-y-1">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal pl-5 my-2 space-y-1">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-4 border-primary/50 bg-muted/40 pl-3 py-1.5 my-2.5 text-muted-foreground italic">
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-muted/70 text-foreground font-semibold">{children}</thead>,
          th: ({ children }) => <th className="border-b border-border px-3 py-2">{children}</th>,
          td: ({ children }) => <td className="border-b border-border/60 px-3 py-2 align-top">{children}</td>,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 hover:opacity-80">
              {children}
            </a>
          ),
          code: CodeBlock,
        }}
      >
        {String(content || "")}
      </ReactMarkdown>
    </div>
  );
}
