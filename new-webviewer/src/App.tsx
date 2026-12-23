/**
 * viewer.html?model=ID opens a library model (the latest one by default). Without a library
 * (no models.json), or with ?file, it is a drag-and-drop viewer for any splat file.
 */
import { useCallback, useEffect, useState } from 'react';
import { Viewer } from './components/Viewer';
import { downloadModel, loadManifest, loadScene, locationIndex, type LibraryPoi, type LibraryScene } from './library/loadModel';
import type { Manifest } from './library/manifest';
import { stubSplatFile } from './library/stubScene';

const params = new URLSearchParams(location.search);
const renderer = params.has('webgl') ? 'webgl' : 'webgpu';
/** ?ar: the camera is the picture. No 3D model is downloaded or shown. */
const arOnly = params.has('ar');

/** ?run=ID shows the blob removal an Automate run proposes, before it is approved. */
function previewOf(modelId: string): string | undefined {
  const run = params.get('run');
  return run && /^[0-9]{8}-[0-9]{6}-[0-9a-f]{4}$/.test(run) && params.get('model') === modelId
    ? `spatial/${encodeURIComponent(modelId)}/runs/${run}/hidden.json`
    : undefined;
}

async function studioToken(): Promise<string | null> {
  try {
    const response = await fetch('/api/status');
    return response.ok ? ((await response.json()).token ?? null) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [manifest, setManifest] = useState<Manifest | null | undefined>(params.has('file') ? null : undefined);
  const [modelId, setModelId] = useState(params.get('model'));
  const [initialPoi, setInitialPoi] = useState(params.get('poi'));
  const [loaded, setLoaded] = useState<{ file: File; scene: LibraryScene } | null>(null);
  const [fetching, setFetching] = useState<{ label: string; progress: number; error: string | null } | null>(null);
  const [locations, setLocations] = useState<LibraryPoi[]>([]);
  const [saveToken, setSaveToken] = useState<string | null>(null);

  useEffect(() => {
    if (manifest !== undefined) return;
    void Promise.all([loadManifest(), studioToken()]).then(([data, token]) => {
      setSaveToken(token);
      setManifest(data);
      if (data) void locationIndex(data).then(setLocations);
    });
  }, [manifest]);

  const selected = manifest ? (modelId ?? manifest.latest ?? manifest.models[0]?.id) : null;

  useEffect(() => {
    if (!manifest || !selected) return;
    const abort = new AbortController();
    const model = manifest.models.find((m) => m.id === selected);
    if (!model) {
      setFetching({ label: '', progress: 0, error: `There is no model called "${selected}" in the library.` });
      return;
    }
    const label = `Downloading ${model.name}`;
    setFetching({ label, progress: 0, error: null });
    loadScene(model, abort.signal, previewOf(model.id))
      .then(async (scene) => arOnly ? { scene, file: stubSplatFile(model.id), blobs: null } : ({ scene, ...(await downloadModel(model, (progress) => setFetching({ label, progress, error: null }), abort.signal, scene.hidden)) }))
      .then(({ file, blobs, scene }) => {
        setLoaded({ file, scene: { ...scene, blobs } });
        setFetching(null);
      })
      .catch((err) => {
        if (!abort.signal.aborted) setFetching({ label, progress: 0, error: err instanceof Error ? err.message : String(err) });
      });
    return () => abort.abort();
  }, [manifest, selected]);

  const openModel = useCallback((id: string, poiId?: string) => {
    const url = new URL(location.href);
    url.searchParams.set('model', id);
    if (poiId) url.searchParams.set('poi', poiId);
    else url.searchParams.delete('poi');
    history.pushState(null, '', url);
    setInitialPoi(poiId ?? null);
    setModelId(id);
  }, []);

  useEffect(() => {
    const back = () => {
      const q = new URLSearchParams(location.search);
      setModelId(q.get('model'));
      setInitialPoi(q.get('poi'));
    };
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, []);

  if (manifest === undefined) return null;
  return (
    <Viewer
      initialFile={loaded?.file}
      renderer={renderer}
      arOnly={arOnly}
      fetching={fetching}
      // exploring is view only; the Model Editor (?edit) has every tool. Without the local
      // server its changes stay in the visitor's own browser
      viewOnly={!!manifest && !params.has('edit')}
      allowUpload={!manifest || params.has('edit')}
      library={
        manifest
          ? { scene: loaded?.scene ?? null, models: manifest.models, locations, saveToken, initialPoi, onOpenModel: openModel }
          : undefined
      }
    />
  );
}
