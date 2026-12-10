export function SceneUploader({ allowUpload, onOpen }: { allowUpload: boolean; onOpen(): void }) {
  return (
    <div className="ns-center">
      <div className="ns-empty">
        <h1>Step inside a reconstructed space</h1>
        {allowUpload ? (
          <>
            <p>Drop a Gaussian splat file anywhere, or choose one.</p>
            <button className="ns-primary" onClick={onOpen}>Open scene</button>
            <small>.ply · .compressed.ply · .sog · .spz. Files stay on this device.</small>
          </>
        ) : (
          <p>No scene selected.</p>
        )}
      </div>
    </div>
  );
}
