import type { ComputedStyleSubset, ElementSnapshot } from '../../src/types/snapshot';

const BASE_STYLES: ComputedStyleSubset = {
  color: 'rgb(0, 0, 0)', backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: 'none', borderColor: 'rgb(0, 0, 0)',
  borderWidth: '0px', borderRadius: '0px', boxShadow: 'none', fontFamily: 'Arial, sans-serif', fontSize: '16px',
  fontWeight: '400', lineHeight: 'normal', textAlign: 'start', padding: '0px', margin: '0px', gap: 'normal',
  display: 'block', overflowX: 'visible', overflowY: 'visible', textOverflow: 'clip', opacity: '1', cursor: 'auto',
  outline: 'none', backdropFilter: 'none', webkitLineClamp: 'none', pointerEvents: 'auto',
};

let counter = 0;

export interface ElOpts {
  styles?: Partial<ComputedStyleSubset>;
  width?: number;
  height?: number;
  textLength?: number;
  childCount?: number;
  hasText?: boolean;
  visible?: boolean;
  tag?: string;
  role?: string | null;
  id?: string;
  parentId?: string | null;
  documentId?: string | null;
  context?: ElementSnapshot['context'];
  left?: number;
  top?: number;
  position?: string;
  scroll?: ElementSnapshot['scroll'];
  signature?: string;
  inputType?: string;
  selector?: string;
}

export function el(o: ElOpts = {}): ElementSnapshot {
  const w = o.width ?? 100;
  const h = o.height ?? 20;
  const id = o.id ?? `t${++counter}`;
  return {
    id, parentId: o.parentId ?? null, documentId: o.documentId ?? null, frameId: 0, context: o.context ?? 'main', selector: o.selector ?? `#${id}`, structuralSignature: o.signature ?? 'sig', tagName: o.tag ?? 'div', role: o.role ?? null, ...(o.inputType ? { inputType: o.inputType } : {}),
    rectDoc: { x: o.left ?? 0, y: o.top ?? 0, width: w, height: h }, rectViewport: { x: o.left ?? 0, y: o.top ?? 0, width: w, height: h },
    visible: o.visible ?? true, positioning: { position: o.position ?? 'static', zIndex: 'auto' },
    styles: { ...BASE_STYLES, ...o.styles }, ...(o.scroll ? { scroll: o.scroll } : {}), childCount: o.childCount ?? 0, textLength: o.textLength ?? 0, ...(o.hasText === undefined ? {} : { hasText: o.hasText }),
  };
}

export const many = (n: number, make: (i: number) => ElementSnapshot): ElementSnapshot[] => Array.from({ length: n }, (_, i) => make(i));
