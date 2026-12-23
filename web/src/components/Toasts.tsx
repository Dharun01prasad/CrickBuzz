import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

type Tone = 'info' | 'good' | 'bad';
interface Toast {
  id: number;
  text: string;
  tone: Tone;
}

const Ctx = createContext<(text: string, tone?: Tone) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Tone = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 lg:bottom-6" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto max-w-sm animate-rise rounded-xl border px-4 py-2.5 text-sm font-medium shadow-lg ${
              t.tone === 'good' ? 'border-lime/40 bg-[#1a2410] text-lime' : t.tone === 'bad' ? 'border-out/40 bg-[#2a1212] text-[#ffb4b4]' : 'border-line-strong bg-turf-2 text-chalk'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
