import { useMemo } from 'react';
import type { ScenarioAnnotation } from '../../../shared/scenario';
import styles from './CodePanel.module.css';

interface CodeRange {
  start: number;
  end: number;
  token: string;
}

function buildRanges(code: string, tokens: readonly string[]): CodeRange[] {
  const ranges: CodeRange[] = [];
  for (const token of tokens) {
    let index = code.indexOf(token);
    while (index >= 0) {
      ranges.push({ start: index, end: index + token.length, token });
      index = code.indexOf(token, index + 1);
    }
  }
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: CodeRange[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start < last.end) {
      if (range.end > last.end) last.end = range.end;
      continue;
    }
    merged.push({ ...range });
  }
  return merged;
}

function AnnotatedCode({ code, annotations }: { code: string; annotations: readonly ScenarioAnnotation[] }): React.JSX.Element {
  const ranges = useMemo(() => buildRanges(code, annotations.map((a) => a.token)), [code, annotations]);
  const byToken = useMemo(() => new Map(annotations.map((a) => [a.token, a.text])), [annotations]);

  const segments: React.JSX.Element[] = [];
  let cursor = 0;
  ranges.forEach((range, index) => {
    if (range.start > cursor) {
      segments.push(<span key={`t-${index}`}>{code.slice(cursor, range.start)}</span>);
    }
    segments.push(
      <mark key={`m-${index}`} title={byToken.get(range.token) ?? ''}>
        {code.slice(range.start, range.end)}
      </mark>,
    );
    cursor = range.end;
  });
  if (cursor < code.length) {
    segments.push(<span key="tail">{code.slice(cursor)}</span>);
  }

  return (
    <div className={styles.codePanel}>
      <pre className={styles.codeBlock}>
        <code>{segments}</code>
      </pre>
      {annotations.length > 0 && (
        <ul className={styles.annotationList}>
          {annotations.map((annotation) => (
            <li key={annotation.token} className={styles.annotationItem}>
              <code className={styles.annotationToken}>{annotation.token}</code>
              <span className={styles.annotationText}>{annotation.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function CodePanel({
  code,
  annotations,
}: {
  code: string;
  annotations: readonly ScenarioAnnotation[];
}): React.JSX.Element {
  return <AnnotatedCode code={code} annotations={annotations} />;
}