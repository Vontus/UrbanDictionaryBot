import { parse, type DefaultTreeAdapterTypes } from "parse5";

type Node = DefaultTreeAdapterTypes.Node;
export type Element = DefaultTreeAdapterTypes.Element;

export const parseHtml = (html: string): Node => parse(html);

export const attr = (element: Element, name: string): string | undefined =>
  element.attrs.find((a) => a.name === name)?.value;

export const hasClass = (element: Element, name: string): boolean =>
  (attr(element, "class") ?? "").split(/\s+/).includes(name);

// Both walks use their own stack, so deeply nested HTML can't overflow the call stack.

/** All the elements inside `root` that pass the test, in document order. */
export function findAll(root: Node, test: (element: Element) => boolean): Element[] {
  const found: Element[] = [];
  const pending = childrenReversed(root);
  for (let node = pending.pop(); node != null; node = pending.pop()) {
    if ("tagName" in node && test(node)) found.push(node);
    for (const child of childrenReversed(node)) pending.push(child);
  }
  return found;
}

export const findByClass = (root: Node, name: string): Element[] =>
  findAll(root, (element) => hasClass(element, name));

/** The text of the elements, with `[links]` in brackets and `<br>` as line breaks if `markLinks`. */
export function textOf(elements: Element[], markLinks = false): string {
  let text = "";
  const pending: (Node | string)[] = [...elements].reverse();
  for (let node = pending.pop(); node != null; node = pending.pop()) {
    if (typeof node === "string") {
      text += node;
    } else if ("value" in node) {
      text += node.value;
    } else if (markLinks && node.nodeName === "br") {
      text += "\n";
    } else {
      if (markLinks && node.nodeName === "a") {
        text += "[";
        pending.push("]");
      }
      for (const child of childrenReversed(node)) pending.push(child);
    }
  }
  return text;
}

const childrenReversed = (node: Node): Node[] =>
  "childNodes" in node ? [...node.childNodes].reverse() : [];
