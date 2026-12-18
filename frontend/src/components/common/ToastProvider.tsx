import React, { createContext, useCallback, useContext, useState } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

type ToastKind = "success" | "error" | "info";

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastContextValue {
  notify: (message: string, kind?: ToastKind) => void;
}

const ToastContext = createContext<ToastContextValue>({ notify: () => {} });

export const useToast = () => useContext(ToastContext);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, kind: ToastKind = "info") => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setItems((prev) => [...prev.slice(-3), { id, kind, message }]);
    setTimeout(() => {
      setItems((prev) => prev.filter((item) => item.id !== id));
    }, 3400);
  }, []);

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-xs w-full pointer-events-none">
        {items.map((item) => (
          <div
            key={item.id}
            className={`pointer-events-auto seed-panel rounded-xl px-3.5 py-2.5 text-xs flex items-start gap-2 seed-pop-in border ${
              item.kind === "success"
                ? "border-emerald-200 bg-white/95 text-slate-800"
                : item.kind === "error"
                  ? "border-rose-200 bg-white/95 text-rose-800"
                  : "border-blue-200 bg-white/95 text-slate-800"
            }`}
          >
            {item.kind === "success" ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" /> : null}
            {item.kind === "error" ? <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" /> : null}
            {item.kind === "info" ? <Info className="w-3.5 h-3.5 text-seed-blue shrink-0 mt-0.5" /> : null}
            <span className="flex-1 leading-snug">{item.message}</span>
            <button
              onClick={() => setItems((prev) => prev.filter((t) => t.id !== item.id))}
              className="text-slate-400 hover:text-slate-700 transition"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};
