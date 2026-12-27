import type { ReactNode } from 'react';

/** A FHIR resource as indented JSON, with the values at some paths highlighted. */
export function FhirJson({ resource, paths }: { resource: unknown; paths: string[] }) {
  const highlighted = new Set(paths);

  function show(value: unknown, path: string, indent: string): ReactNode {
    if (typeof value !== 'object' || value === null) {
      const text = JSON.stringify(value);
      return highlighted.has(path) ? <mark>{text}</mark> : text;
    }
    const isList = Array.isArray(value);
    const items = Object.entries(value);
    const [open, close] = isList ? '[]' : '{}';
    if (items.length === 0) return `${open}${close}`;
    const inner = `${indent}  `;
    return (
      <>
        {open}
        {items.map(([key, item], index) => (
          <span key={key}>
            {`\n${inner}${isList ? '' : `${JSON.stringify(key)}: `}`}
            {show(item, isList ? `${path}[${key}]` : path ? `${path}.${key}` : key, inner)}
            {index < items.length - 1 && ','}
          </span>
        ))}
        {`\n${indent}${close}`}
      </>
    );
  }

  // It scrolls, so the keyboard must be able to reach it.
  return (
    <pre className="code" tabIndex={0} aria-label="FHIR resource">
      {show(resource, '', '')}
    </pre>
  );
}
