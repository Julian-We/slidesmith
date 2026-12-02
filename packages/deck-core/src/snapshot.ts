/**
 * Structural snapshot of a DOM subtree, for checking that two documents are semantically equal.
 *
 * It records namespaces, element names, attributes (with namespaces, in order), text, comments,
 * and `<template>` contents, which live in `template.content` rather than `childNodes`.
 * Round-trip tests compare snapshots before and after save; the editor can later use them to
 * check that an edit changed only what it meant to.
 */
export type NodeSnapshot =
  | {
      kind: 'element';
      ns: string | null;
      name: string;
      attrs: [ns: string | null, name: string, value: string][];
      children: NodeSnapshot[];
    }
  | { kind: 'text'; value: string }
  | { kind: 'comment'; value: string }
  | { kind: 'doctype'; name: string; publicId: string; systemId: string }
  | { kind: 'document'; children: NodeSnapshot[] };

export function snapshotNode(node: Node): NodeSnapshot {
  switch (node.nodeType) {
    case 9: // DOCUMENT_NODE
      return { kind: 'document', children: Array.from(node.childNodes).map(snapshotNode) };
    case 10: {
      const dt = node as DocumentType;
      return { kind: 'doctype', name: dt.name, publicId: dt.publicId, systemId: dt.systemId };
    }
    case 3:
    case 4: // TEXT_NODE, CDATA_SECTION_NODE
      return { kind: 'text', value: (node as CharacterData).data };
    case 8:
      return { kind: 'comment', value: (node as Comment).data };
    case 1: {
      const el = node as Element;
      const childSource =
        el.localName === 'template' && el.namespaceURI === 'http://www.w3.org/1999/xhtml'
          ? (el as HTMLTemplateElement).content.childNodes
          : el.childNodes;
      return {
        kind: 'element',
        ns: el.namespaceURI,
        name: el.localName,
        attrs: Array.from(el.attributes).map((a) => [a.namespaceURI, a.name, a.value]),
        children: Array.from(childSource).map(snapshotNode),
      };
    }
    default:
      return { kind: 'comment', value: `#unsupported-node-type-${node.nodeType}` };
  }
}
