import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ImagePlus, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { formatBytes, PHOTO_ACCEPT, PHOTO_SIZE_PX, PHOTO_SOURCE_MAX_BYTES, PHOTO_TYPES } from '@delta-hrms/shared';
import { Avatar, Confirm, Modal } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { api, messageOf, upload } from '../../lib/api';

/** The square the picture is framed in, on screen. */
const FRAME = 280;
const MAX_ZOOM = 4;

interface Framing {
  zoom: number;
  /** Where the picture's top-left corner is, in the frame, in screen pixels. */
  x: number;
  y: number;
}

/** The scale at which the picture just covers the frame. */
const coverScale = (image: HTMLImageElement) => FRAME / Math.min(image.naturalWidth, image.naturalHeight);

/** Keeps the picture covering the whole frame: no empty edge can be dragged into view. */
function clamp(image: HTMLImageElement, f: Framing): Framing {
  const scale = coverScale(image) * f.zoom;
  const [w, h] = [image.naturalWidth * scale, image.naturalHeight * scale];
  return { zoom: f.zoom, x: Math.min(0, Math.max(FRAME - w, f.x)), y: Math.min(0, Math.max(FRAME - h, f.y)) };
}

/** Draws the framed part, square and small, as a JPEG. Drawing it again leaves out what the camera wrote into the file. */
function framedPicture(image: HTMLImageElement, f: Framing): Promise<Blob> {
  const scale = coverScale(image) * f.zoom;
  const canvas = document.createElement('canvas');
  canvas.width = PHOTO_SIZE_PX;
  canvas.height = PHOTO_SIZE_PX;
  const context = canvas.getContext('2d')!;
  // A transparent PNG gets a white ground, not a black one.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, PHOTO_SIZE_PX, PHOTO_SIZE_PX);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, -f.x / scale, -f.y / scale, FRAME / scale, FRAME / scale, 0, 0, PHOTO_SIZE_PX, PHOTO_SIZE_PX);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be prepared.'))), 'image/jpeg', 0.9));
}

/**
 * Adding, changing or removing someone's profile photo. The picture is chosen, framed by
 * dragging and zooming, and sent as a small square JPEG.
 */
export function PhotoDialog({ person, onClose, onSaved }: { person: { id: string; name: string; photoVersion?: string }; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<{ url: string; image: HTMLImageElement } | null>(null);
  const [framing, setFraming] = useState<Framing>({ zoom: 1, x: 0, y: 0 });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** How much of the photo has gone, from 0 to 1. A framed photo is small, so this is quick. */
  const [progress, setProgress] = useState(0);
  const [removing, setRemoving] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const drag = useRef<{ pointer: number; x: number; y: number; from: Framing } | null>(null);

  // The chosen picture is only ever on this device until it is saved; its address is let go when done.
  useEffect(() => () => (source ? URL.revokeObjectURL(source.url) : undefined), [source]);

  const choose = (file: File | undefined) => {
    setError('');
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type as (typeof PHOTO_TYPES)[number])) {
      setError(file.type === 'image/heic' || /\.heic$/i.test(file.name) ? 'iPhone HEIC pictures cannot be opened here. Choose a JPEG or PNG (on the iPhone: Settings → Camera → Formats → Most Compatible).' : 'Choose a JPEG, PNG or WebP picture.');
      return;
    }
    if (file.size > PHOTO_SOURCE_MAX_BYTES) {
      setError(`That picture is ${formatBytes(file.size)}. Choose one under ${formatBytes(PHOTO_SOURCE_MAX_BYTES)}.`);
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      if (image.naturalWidth < 64 || image.naturalHeight < 64) {
        URL.revokeObjectURL(url);
        setError('That picture is too small for a photo. Choose one at least 200 pixels across.');
        return;
      }
      const scale = coverScale(image);
      setFraming({ zoom: 1, x: (FRAME - image.naturalWidth * scale) / 2, y: (FRAME - image.naturalHeight * scale) / 2 });
      setSource({ url, image });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setError('That picture could not be opened. Choose another JPEG, PNG or WebP.');
    };
    image.src = url;
  };

  /** Zooms about the middle of the frame, so what is centred stays centred. */
  const zoomTo = (zoom: number) => {
    if (!source) return;
    const next = Math.min(MAX_ZOOM, Math.max(1, zoom));
    const before = coverScale(source.image) * framing.zoom;
    const after = coverScale(source.image) * next;
    const [cx, cy] = [(FRAME / 2 - framing.x) / before, (FRAME / 2 - framing.y) / before];
    setFraming(clamp(source.image, { zoom: next, x: FRAME / 2 - cx * after, y: FRAME / 2 - cy * after }));
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!source) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, x: e.clientX, y: e.clientY, from: framing };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!source || !d || d.pointer !== e.pointerId) return;
    setFraming(clamp(source.image, { zoom: d.from.zoom, x: d.from.x + e.clientX - d.x, y: d.from.y + e.clientY - d.y }));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!source) return;
    const step = e.shiftKey ? 40 : 10;
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = moves[e.key]!;
      setFraming(clamp(source.image, { ...framing, x: framing.x + dx, y: framing.y + dy }));
    } else if (e.key === '+' || e.key === '=') zoomTo(framing.zoom + 0.25);
    else if (e.key === '-') zoomTo(framing.zoom - 0.25);
  };

  const save = async () => {
    if (!source) return;
    setBusy(true);
    setProgress(0);
    setError('');
    try {
      await upload(`/employees/${person.id}/photo`, await framedPicture(source.image, framing), { onProgress: setProgress });
      toast(person.photoVersion ? 'The photo is changed.' : 'The photo is added.');
      onSaved();
      onClose();
    } catch (failure) {
      setError(messageOf(failure));
      setBusy(false);
    }
  };

  const remove = async () => {
    try {
      await api.delete(`/employees/${person.id}/photo`);
      toast('The photo is removed.');
      onSaved();
      onClose();
    } catch (failure) {
      setError(messageOf(failure));
    }
  };

  const scale = source ? coverScale(source.image) * framing.zoom : 1;

  return (
    <>
      <Modal
        title={person.photoVersion ? 'Profile photo' : 'Add a profile photo'}
        onClose={onClose}
        width={480}
        footer={
          source ? (
            <>
              <button type="button" className="btn ghost on-surface" onClick={() => input.current?.click()} disabled={busy}>
                Choose another
              </button>
              <button type="button" className="btn" onClick={() => void save()} disabled={busy}>
                {busy ? (progress > 0 && progress < 1 ? `Saving… ${Math.round(progress * 100)}%` : 'Saving…') : 'Save photo'}
              </button>
            </>
          ) : (
            <>
              {person.photoVersion && (
                <button type="button" className="btn danger" onClick={() => setRemoving(true)}>
                  <Trash2 size={16} /> Remove photo
                </button>
              )}
              <button type="button" className="btn" onClick={() => input.current?.click()}>
                <ImagePlus size={16} /> Choose a picture
              </button>
            </>
          )
        }
      >
        <input ref={input} type="file" accept={PHOTO_ACCEPT} hidden onChange={(e) => choose(e.target.files?.[0])} onClick={(e) => (e.currentTarget.value = '')} />
        {source ? (
          <div className="photo-framer">
            <div
              className="photo-frame"
              style={{ width: FRAME, height: FRAME }}
              tabIndex={0}
              role="group"
              aria-label="The picture in its frame. Drag it, or use the arrow keys, to choose what shows; + and − zoom."
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
              onKeyDown={onKeyDown}
              onWheel={(e) => zoomTo(framing.zoom - Math.sign(e.deltaY) * 0.15)}
            >
              <img src={source.url} alt="" draggable={false} style={{ width: source.image.naturalWidth * scale, height: source.image.naturalHeight * scale, transform: `translate(${framing.x}px, ${framing.y}px)` }} />
              <span className="photo-mask" aria-hidden="true" />
            </div>
            <label className="photo-zoom">
              <ZoomOut size={16} aria-hidden="true" />
              <input type="range" min={1} max={MAX_ZOOM} step={0.01} value={framing.zoom} onChange={(e) => zoomTo(Number(e.target.value))} aria-label="Zoom" />
              <ZoomIn size={16} aria-hidden="true" />
            </label>
            <p className="muted" style={{ textAlign: 'center' }}>
              Drag to place {person.name.split(' ')[0]}’s face in the circle.
            </p>
          </div>
        ) : (
          <div
            className={`dropzone${dragOver ? ' over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              choose(e.dataTransfer.files[0]);
            }}
          >
            <Avatar name={person.name} person={person} size={120} />
            <p>
              <b>Drop a picture here</b> or choose one.
            </p>
            <span className="muted">JPEG, PNG or WebP. A clear, front-facing photo works best. It is made square and small before it is sent.</span>
          </div>
        )}
        {error && (
          <p className="field-error" role="alert" style={{ marginTop: 12 }}>
            {error}
          </p>
        )}
      </Modal>
      {removing && <Confirm title="Remove the photo?" body={`${person.name}’s initials will show instead.`} confirmLabel="Remove photo" onConfirm={() => void remove()} onClose={() => setRemoving(false)} />}
    </>
  );
}
