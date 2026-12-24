import { h } from './dom';

/** Hands a file to the person (download). */
export function saveFile(blob: Blob, name: string) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name.replace(/[\\/:*?"<>|]+/g, '_') }) as HTMLAnchorElement;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}

/** Asks for files. Empty when cancelled. */
export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((res) => {
    const i = h('input', { type: 'file', accept, style: { display: 'none' } }) as HTMLInputElement;
    i.multiple = multiple;
    i.addEventListener('change', () => { res([...(i.files ?? [])]); i.remove(); });
    i.addEventListener('cancel', () => { res([]); i.remove(); });
    document.body.append(i); i.click();
  });
}
