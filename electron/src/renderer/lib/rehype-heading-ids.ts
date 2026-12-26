// Stamps GitHub-style ids on h1–h6 during the hast transform — once per
// parse, not per React render. Generating them in the components map used a
// counter that survived across renders, so StrictMode's double render (and
// every later re-render) bumped each slug to `foo-1`, `foo-2`, … while the
// TOC kept linking to `foo`. `data-outline-id`/`data-outline-level` are what
// the outline panel and scroll-sync read.
import type { Element, Root, RootContent } from 'hast';
import { slugifyHeading } from './anchor';

const HEADING_LEVELS: Record<string, number> = { h1: 1, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6 };

function textOf(node: Element | RootContent): string {
  if (node.type === 'text') return node.value;
  if ('children' in node) return node.children.map(textOf).join('');
  return '';
}

export function rehypeHeadingIds() {
  return (tree: Root) => {
    const seen = new Map<string, number>();
    const walk = (children: RootContent[]) => {
      for (const child of children) {
        if (child.type !== 'element') continue;
        const level = HEADING_LEVELS[child.tagName];
        if (level) {
          const base = slugifyHeading(textOf(child).trim()) || `section-${level}`;
          const count = seen.get(base) ?? 0;
          seen.set(base, count + 1);
          // GitHub numbers repeat slugs from -1: foo, foo-1, foo-2.
          const id = count === 0 ? base : `${base}-${count}`;
          child.properties.id = id;
          child.properties['data-outline-id'] = id;
          child.properties['data-outline-level'] = level;
        }
        walk(child.children);
      }
    };
    walk(tree.children);
  };
}
