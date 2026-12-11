export type ViewerImage = { src: string; caption: string | null };

type Block = { type?: unknown; props?: { url?: unknown; caption?: unknown }; children?: unknown };

/** Every image block in a BlockNote document (depth-first, document order, duplicates kept). */
export function collectImages(content: unknown): ViewerImage[] {
  const out: ViewerImage[] = [];
  const walk = (blocks: unknown) => {
    if (!Array.isArray(blocks)) return;
    for (const b of blocks as Block[]) {
      if (b?.type === 'image' && typeof b.props?.url === 'string' && b.props.url !== '') {
        const caption = typeof b.props.caption === 'string' && b.props.caption !== '' ? b.props.caption : null;
        out.push({ src: b.props.url, caption });
      }
      walk(b?.children);
    }
  };
  walk(content);
  return out;
}
