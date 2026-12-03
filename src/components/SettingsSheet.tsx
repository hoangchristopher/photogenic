import { useRef, useState, type FormEvent, type PointerEvent } from 'react';
import { hasKey } from '../lib/openrouter';
import { DEFAULT_MODEL, MODEL_OPTIONS, OPENAI_MODEL, directModel, getSettings, keyProvider, saveSettings } from '../lib/settings';

interface Props {
  reason: 'manual' | 'nokey';
  onClose: () => void;
}

export function SettingsSheet({ reason, onClose }: Props) {
  const initial = getSettings();
  const [apiKey, setApiKey] = useState(initial.apiKey);
  const [model, setModel] = useState(initial.model);
  const backdropPress = useRef(false);
  const dragField = useRef<HTMLInputElement | null>(null);
  const finishDrag = (event: PointerEvent) => {
    const field = dragField.current;
    dragField.current = null;
    if (!field || event.pointerType !== 'mouse') return;
    const { left, right } = field.getBoundingClientRect();
    // Native autoscroll can stop at the visible part of a long password on release.
    if (event.clientX > right) field.setSelectionRange(field.selectionStart, field.value.length, 'forward');
    if (event.clientX < left) field.setSelectionRange(0, field.selectionEnd, 'backward');
  };
  const provider = keyProvider(apiKey);
  const direct = provider === 'OpenAI';
  const defaultModel = direct ? OPENAI_MODEL : DEFAULT_MODEL;
  const options = direct ? [OPENAI_MODEL] : MODEL_OPTIONS;
  const invalidKey = !!apiKey.trim() && !provider;
  const invalidModel = direct && directModel(model).includes('/');
  const changeKey = (value: string) => {
    const nextProvider = keyProvider(value);
    if (nextProvider === 'OpenAI' && !direct) {
      const id = directModel(model);
      setModel(id && !id.includes('/') ? id : OPENAI_MODEL);
    } else if (nextProvider === 'OpenRouter' && !model.includes('/')) {
      setModel(DEFAULT_MODEL);
    }
    setApiKey(value);
  };
  const usingDevKey = !initial.apiKey && hasKey();

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (invalidKey || invalidModel) return;
    saveSettings({ apiKey: apiKey.trim(), model: (direct ? directModel(model) : model.trim()) || defaultModel });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      className="fixed inset-0 z-20 flex items-end justify-center bg-black/30 sm:items-center"
      onPointerDownCapture={(e) => {
        backdropPress.current = e.target === e.currentTarget;
        dragField.current = e.button === 0 && e.target instanceof HTMLInputElement ? e.target : null;
      }}
      onPointerUpCapture={finishDrag}
      onPointerCancel={() => { dragField.current = null; }}
      onClick={(e) => { if (backdropPress.current && e.target === e.currentTarget) onClose(); }}
    >
      <form onSubmit={save} className="max-h-[90dvh] w-full max-w-md overflow-auto rounded-t-3xl bg-surface p-5 sm:rounded-3xl">
        <h2 className="text-xl font-bold">Settings</h2>
        {reason === 'nokey' && (
          <p className="mt-2 rounded-xl bg-warn-soft p-3 text-sm">Enter an OpenRouter key or an OpenAI project key to analyze photos.</p>
        )}
        <label className="field">
          API key
          <input type="password" autoComplete="off" value={apiKey} onChange={(e) => changeKey(e.target.value)} placeholder={usingDevKey ? 'Using the development key' : 'sk-or-… or sk-proj-…'} />
        </label>
        <p className="hint">{direct ? 'Photos and requests go directly to OpenAI. The key is kept until this page is reloaded or closed.'
          : 'OpenRouter keys are saved in this browser and used only with OpenRouter.'}</p>
        {invalidKey && <p role="alert" className="hint">Use a key starting with sk-or- or sk-proj-.</p>}
        <label className="field">
          Model
          <input value={model} onChange={(e) => setModel(e.target.value)} />
        </label>
        <div className="mt-2 flex flex-wrap gap-2">
          {options.map((id) => (
            <button key={id} type="button" className="chip" aria-pressed={model === id} onClick={() => setModel(id)}>
              {id.split('/').pop()}
            </button>
          ))}
        </div>
        <p className="hint">Use a {direct ? 'direct OpenAI' : 'compatible OpenRouter'} model ID with image input and JSON output.</p>
        {invalidModel && <p role="alert" className="hint">Choose an OpenAI model, such as {OPENAI_MODEL}.</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={invalidKey || invalidModel} className="btn-primary">Save</button>
        </div>
      </form>
    </div>
  );
}
