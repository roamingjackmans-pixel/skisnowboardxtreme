// Builds riders' bodies off the main thread (see skinMesh.ts), so a race starts without a pause.
import { meshSkin, type SkinJob } from './skinMesh';

self.onmessage = (e: MessageEvent<{ id: number; job: SkinJob }>) => {
  const d = meshSkin(e.data.job);
  (self as unknown as Worker).postMessage({ id: e.data.id, d }, [d.pos.buffer, d.nrm.buffer, d.uv.buffer, d.skinIndex.buffer, d.skinWeight.buffer, d.loose.buffer, d.index.buffer]);
};
