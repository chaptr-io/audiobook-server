/**
 * Triggers a browser download for a Blob and defers `URL.revokeObjectURL`
 * so Safari/WebKit and Firefox finish initiating the download cleanly.
 */
export function downloadBlobFile(blob: Blob, filename: string, revokeDelayMs = 1000): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, revokeDelayMs);
}
