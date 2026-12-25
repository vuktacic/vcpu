export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id)
  if (!found) throw new Error(`#${id} is missing`)
  return found as T
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

const written = new WeakMap<Element, string>()

/** Set text only when it differs from what was set last. */
export function setText(node: Element, text: string): void {
  if (written.get(node) === text) return
  written.set(node, text)
  node.textContent = text
}

/** Like setText, but `backticked` parts become <code>. */
export function setSentence(node: Element, text: string): void {
  if (written.get(node) === text) return
  written.set(node, text)
  node.replaceChildren(...text.split('`').map((part, i) => (i % 2 ? el('code', '', part) : part)))
}

export function setAttr(node: Element, name: string, value: string | boolean): void {
  if (typeof value === 'boolean') {
    if (node.hasAttribute(name) !== value) node.toggleAttribute(name, value)
  } else if (node.getAttribute(name) !== value) node.setAttribute(name, value)
}

// Storage can be blocked or full. The page works without it.
export function load(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // nothing to do: the choice just isn't remembered
  }
}
