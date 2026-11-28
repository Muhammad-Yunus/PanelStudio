import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Loader2,
  Send,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import type { PanelProject } from '../types/panel.ts';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  changeLog?: string[];
  error?: boolean;
}

interface AiAgentDrawerProps {
  open: boolean;
  aiConfigured: boolean;
  aiModel?: string;
  currentProject: PanelProject;
  canUndo: boolean;
  onUndo: () => void;
  onClose: () => void;
  onApplyProject: (nextProject: PanelProject, summaryBanner: string) => void;
}

const QUICK_PROMPTS = [
  'Tambahkan 4 MCB 1P Schneider Acti9 dan 2 Contactor 1P CHINT NCH8 lalu auto-wire',
  'Reroute ulang semua kabel & susun ulang ducting 3.5cm agar rapi',
  'Ubah ukuran panel menjadi 3 DIN rail × 24 modul dan susun ulang komponen',
  'Tambahkan 1 Power Meter 3P iEM3255 dan 1 Modbus Gateway MOXA MB3170',
];

export const AiAgentDrawer: React.FC<AiAgentDrawerProps> = ({
  open,
  aiConfigured,
  aiModel,
  currentProject,
  canUndo,
  onUndo,
  onClose,
  onApplyProject,
}) => {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'ai-welcome',
      role: 'assistant',
      content:
        'Halo! Saya AI Engineer Panel Studio. Saya bisa membantu menambah komponen/modul, merouting ulang kabel, menyusun ulang ducting 3.5cm, atau mengubah jumlah DIN rail dan ukuran panel.',
    },
  ]);
  const listRef = useRef<HTMLDivElement | null>(null);

  if (!open) return null;

  const sendPrompt = async (text: string) => {
    const prompt = text.trim();
    if (!prompt || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: prompt,
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput('');
    setLoading(true);

    setTimeout(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    }, 30);

    try {
      const historyPayload = nextMessages
        .filter((m) => !m.error && m.id !== 'ai-welcome')
        .slice(-8)
        .map((m) => ({ role: m.role, content: m.content }));

      const res = await fetch('/api/ai-agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          history: historyPayload,
          project: currentProject,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            content: data.error || 'Gagal memproses permintaan AI.',
            error: true,
          },
        ]);
      } else {
        const changeLog: string[] = Array.isArray(data.changeLog) ? data.changeLog : [];
        if (changeLog.length > 0 && data.project) {
          onApplyProject(data.project as PanelProject, changeLog[0]);
        }
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            content: data.reply || 'Selesai diproses.',
            changeLog,
          },
        ]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: 'Koneksi ke server AI terputus. Periksa jaringan atau konfigurasi server.',
          error: true,
        },
      ]);
    } finally {
      setLoading(false);
      setTimeout(() => {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
      }, 40);
    }
  };

  return (
    <aside className="fixed inset-y-12 right-0 w-full sm:w-[360px] bg-[#F7FAFE] dark:bg-[#0F1623] border-l border-[#D4DFED] dark:border-slate-800 shadow-2xl z-40 flex flex-col transition-colors">
      {/* Header */}
      <div className="px-4 py-3 bg-white dark:bg-[#131C2E] border-b border-[#DFE7F2] dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-indigo-500/10 dark:bg-blue-500/20 border border-indigo-300/60 dark:border-blue-500/40 flex items-center justify-center text-indigo-600 dark:text-blue-400 shrink-0">
            <Bot className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <span>AI Panel Agent</span>
              <span
                className={`inline-block w-2 h-2 rounded-full ${
                  aiConfigured ? 'bg-emerald-500' : 'bg-amber-400'
                }`}
              />
            </div>
            <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate font-mono-tabular">
              {aiConfigured ? `Model: ${aiModel}` : 'Set AI_BASE_URL, AI_SECRET, AI_MODEL'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {canUndo && (
            <button
              type="button"
              onClick={onUndo}
              className="px-2 py-1 rounded text-[11px] font-medium bg-[#EDF2FA] hover:bg-[#DFE7F5] text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 flex items-center gap-1"
              title="Undo last AI change"
            >
              <Undo2 className="w-3 h-3" />
              Undo
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-500 hover:text-slate-800 hover:bg-[#EDF2FA] dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Config Notice if env vars are unset */}
      {!aiConfigured && (
        <div className="mx-3 mt-3 p-2.5 rounded-lg bg-[#FEF5E2] border border-[#F3D79B] dark:bg-amber-950/50 dark:border-amber-500/40 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <div>
            Konfigurasikan <code className="font-mono-tabular font-semibold">AI_BASE_URL</code>,{' '}
            <code className="font-mono-tabular font-semibold">AI_SECRET</code>, dan{' '}
            <code className="font-mono-tabular font-semibold">AI_MODEL</code> di environment Secrets untuk mengaktifkan AI Agent.
          </div>
        </div>
      )}

      {/* Messages */}
      <div ref={listRef} className="flex-1 overflow-y-auto dark-scroll p-3.5 space-y-3">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[90%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                m.role === 'user'
                  ? 'bg-indigo-500 text-white dark:bg-blue-600'
                  : m.error
                  ? 'bg-[#FDECEC] border border-[#F5B7B7] text-rose-800 dark:bg-red-950/60 dark:border-red-500/40 dark:text-red-200'
                  : 'bg-white border border-[#D4DFED] text-slate-700 dark:bg-[#141D30] dark:border-slate-800 dark:text-slate-200'
              }`}
            >
              <div>{m.content}</div>
              {m.changeLog && m.changeLog.length > 0 && (
                <div className="mt-2 pt-2 border-t border-[#E6EDF7] dark:border-slate-700/80 space-y-1">
                  {m.changeLog.map((log, i) => (
                    <div
                      key={i}
                      className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400"
                    >
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>{log}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex items-center gap-2 text-xs text-indigo-600 dark:text-blue-400 px-1">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Menganalisis topologi panel &amp; menyusun layout...</span>
          </div>
        )}
      </div>

      {/* Quick Prompts */}
      <div className="px-3 pb-2 flex flex-wrap gap-1.5 border-t border-[#E6EDF7] dark:border-slate-800/70 pt-2.5">
        {QUICK_PROMPTS.map((qp) => (
          <button
            key={qp}
            type="button"
            disabled={loading}
            onClick={() => sendPrompt(qp)}
            className="text-left px-2 py-1 rounded-md bg-white hover:bg-[#EBF0FF] border border-[#D4DFED] hover:border-indigo-300 dark:bg-[#141D30] dark:hover:bg-[#19253E] dark:border-slate-800 text-[10.5px] text-slate-600 dark:text-slate-300 transition-colors flex items-center gap-1"
          >
            <Sparkles className="w-2.5 h-2.5 text-indigo-500 shrink-0" />
            <span className="line-clamp-1">{qp}</span>
          </button>
        ))}
      </div>

      {/* Input Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendPrompt(input);
        }}
        className="p-3 bg-white dark:bg-[#131C2E] border-t border-[#DFE7F2] dark:border-slate-800 flex items-center gap-2 shrink-0"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={loading}
          placeholder="Instruksikan AI (tambah MCB, reroute, ducting, ukuran)..."
          className="flex-1 bg-[#F7FAFE] dark:bg-[#0B1120] border border-[#D4DFED] dark:border-slate-700 focus:border-indigo-400 rounded-lg px-3 py-2 text-xs text-slate-800 dark:text-slate-100 outline-none"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="p-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500 text-white transition-colors shrink-0"
          title="Kirim ke AI Agent"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </aside>
  );
};
