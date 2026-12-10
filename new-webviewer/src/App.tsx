import { useEffect, useState } from 'react';
import { Viewer } from './components/Viewer';

const params = new URLSearchParams(location.search);
const renderer = params.has('webgl') ? 'webgl' : 'webgpu';

/** `?src=`, `?geometry=`, `?pois=` open same-origin URLs (hosting / testing). */
function useFileFromUrl(parameter: string) {
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => {
    const src = params.get(parameter);
    if (!src) return;
    const url = new URL(src, location.href);
    if (url.origin !== location.origin) return;
    const abort = new AbortController();
    (async () => {
      const response = await fetch(url, { signal: abort.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const header = response.headers.get('x-scene-name');
      const name = header ? decodeURIComponent(header) : url.pathname.split('/').pop()!;
      setFile(new File([await response.blob()], name));
    })().catch((err) => {
      if (!abort.signal.aborted) console.error(`Could not fetch ?${parameter}:`, err);
    });
    return () => abort.abort();
  }, [parameter]);
  return file;
}

export default function App() {
  const file = useFileFromUrl('src');
  const geometry = useFileFromUrl('geometry');
  const pois = useFileFromUrl('pois');
  return <Viewer initialFile={file} initialGeometry={geometry} initialPois={pois} renderer={renderer} />;
}
