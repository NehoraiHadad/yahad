import React from 'react';
import { highlight, linkLabel, textParts } from './conversationLayout';

function Marked({ text, query }: { text: string; query: string }) {
  return <>{highlight(text, query).map((p, i) => (p.match ? <mark key={i}>{p.text}</mark> : <React.Fragment key={i}>{p.text}</React.Fragment>))}</>;
}

/** Message text with clickable http(s) links, mentions and search matches. Links open in a
 * new tab with rel="noopener noreferrer"; nothing is fetched for a preview. */
export function RichText({ text, mentions, query = '' }: { text: string; mentions?: unknown; query?: string }) {
  return (
    <>
      {textParts(text, mentions).map((part, i) => {
        if (part.type === 'link') {
          const bare = /^https?:\/\//i.test(part.text);
          return (
            <a key={i} className="cv-link" href={part.href} target="_blank" rel="noopener noreferrer" title={part.href} dir="ltr">
              <Marked text={bare ? linkLabel(part.href) : part.text} query={query} />
            </a>
          );
        }
        if (part.type === 'mention')
          return <span key={i} className={part.self ? 'cv-mention is-self' : 'cv-mention'} title={part.self ? 'הזכירו אותך' : part.name}><Marked text={part.text} query={query} /></span>;
        return <Marked key={i} text={part.text} query={query} />;
      })}
    </>
  );
}
